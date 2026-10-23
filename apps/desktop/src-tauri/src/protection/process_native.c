// Public macOS APIs only. Audit tokens bind each signal to a process incarnation.
#include <errno.h>
#include <libproc.h>
#include <mach/mach.h>
#include <mach/task_info.h>
#include <signal.h>
#include <stdint.h>
#include <string.h>
#include <sys/proc_info.h>
#include <sys/proc.h>
#include <unistd.h>

static int read_token(pid_t pid, audit_token_t *token) {
    mach_port_t port = MACH_PORT_NULL;
    kern_return_t result = task_name_for_pid(mach_task_self(), pid, &port);
    if (result != KERN_SUCCESS) return EACCES;
    mach_msg_type_number_t count = TASK_AUDIT_TOKEN_COUNT;
    result = task_info(port, TASK_AUDIT_TOKEN, (task_info_t)token, &count);
    mach_port_deallocate(mach_task_self(), port);
    if (result != KERN_SUCCESS || count != TASK_AUDIT_TOKEN_COUNT) return EACCES;
    if (token->val[5] != (uint32_t)pid || token->val[1] != geteuid() ||
        token->val[3] != getuid() || token->val[1] == 0) return EPERM;
    return 0;
}

// A fixed upper bound is supplied by Rust. A full buffer means incomplete coverage.
int talos_process_list(int32_t *pids, uint32_t capacity) {
    if (getuid() != geteuid() || geteuid() == 0 || capacity > 8192) return -EPERM;
    int bytes = proc_listpids(PROC_UID_ONLY, getuid(), pids, (int)(capacity * sizeof(*pids)));
    return bytes <= 0 ? -EIO : bytes / (int)sizeof(*pids);
}

// The first file-backed region must be the executable itself. Unsupported layouts
// fail closed. The vnode identifies mapped bytes even after a pathname replacement.
int talos_process_match(int32_t pid, uint64_t device, uint64_t inode, uint32_t *words) {
    if (pid <= 1 || pid == getpid()) return 0;
    audit_token_t before = {{0}}, after = {{0}};
    int result = read_token(pid, &before);
    if (result) return -result;
    char executable[PROC_PIDPATHINFO_MAXSIZE] = {0};
    if (proc_pidpath_audittoken(&before, executable, sizeof(executable)) <= 0) return -ESRCH;
    struct proc_regionwithpathinfo region = {0};
    if (proc_pidinfo(pid, PROC_PIDREGIONPATHINFO, 0, &region, sizeof(region)) != sizeof(region)) return -EACCES;
    if (!memchr(region.prp_vip.vip_path, 0, sizeof(region.prp_vip.vip_path)) ||
        strcmp(executable, region.prp_vip.vip_path) != 0) return 0;
    if ((uint32_t)device != region.prp_vip.vip_vi.vi_stat.vst_dev ||
        inode != region.prp_vip.vip_vi.vi_stat.vst_ino) return 0;
    if (read_token(pid, &after) || memcmp(&before, &after, sizeof(before))) return -ESRCH;
    memcpy(words, &before, sizeof(before));
    return 1;
}

// Only these two fixed signals are reachable. Never fall back to kill(pid).
int talos_process_signal(const uint32_t *words, int force, uint64_t device, uint64_t inode) {
    audit_token_t expected = {{0}}, current = {{0}};
    memcpy(&expected, words, sizeof(expected));
    int result = talos_process_match((int32_t)expected.val[5], device, inode, current.val);
    if (result != 1 || memcmp(&expected, &current, sizeof(expected))) return ESRCH;
    return proc_signal_with_audittoken(&expected, force ? SIGKILL : SIGTERM);
}

// A zombie has finished executing. A different incarnation is never signalled.
int talos_process_running(const uint32_t *words) {
    audit_token_t expected = {{0}}, current = {{0}};
    memcpy(&expected, words, sizeof(expected));
    struct proc_bsdinfo info = {0};
    if (proc_pidinfo((int32_t)expected.val[5], PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info)) return 0;
    if (info.pbi_status == SZOMB) return 0;
    if (read_token((int32_t)expected.val[5], &current)) return -EACCES;
    return memcmp(&expected, &current, sizeof(expected)) ? -ESRCH : 1;
}
