import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoProtection, type ProtectionPort } from "./port";
import { FileProtectionSection } from "./FileProtectionSection";
afterEach(() => { cleanup(); vi.useRealTimers(); });
function mount(port: ProtectionPort, licensed = true, incidentId?: string) {
  const adapters = fakeAdapters({ protection: port });
  render(<AppContext.Provider value={fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(licensed) })}><FileProtectionSection view={incidentId === undefined ? "all" : "protection"} incidentId={incidentId} /></AppContext.Provider>);
  return adapters;
}
describe("file protection", () => {
  it("requires a native program preview and separate stop confirmation", async () => {
    const port = new DemoProtection("detected");
    const preview = vi.spyOn(port, "processPreview"); const stop = vi.spyOn(port, "processStop");
    mount(port);
    fireEvent.click(await screen.findByRole("button", { name: "Check running programs" }));
    const review = await screen.findByRole("group", { name: "Review matched programs" });
    expect(preview).toHaveBeenCalledWith("a".repeat(32)); expect(stop).not.toHaveBeenCalled();
    fireEvent.click(within(review).getByRole("button", { name: "Confirm stop matched programs" }));
    await screen.findByText(/1 of 1 matched programs no longer running/);
    expect(stop).toHaveBeenCalledWith("d".repeat(32));
  });
  it("confines a linked response to the requested file and waits for approval", async () => {
    const port = new DemoProtection("detected");
    const status = await port.status();
    const [target] = status.incidents;
    if (target === undefined) throw new Error("Missing file fixture");
    const actOnFile = vi.spyOn(port, "act");
    vi.spyOn(port, "status").mockResolvedValue({ ...status, incidents: [
      { ...target, id: "c".repeat(32), name: "different-file.txt" },
      target,
    ] });
    mount(port, false, target.id);
    await screen.findByRole("heading", { name: target.name });
    expect(screen.queryByText("different-file.txt")).toBeNull();
    expect(screen.queryByRole("button", { name: "Check files" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move file aside" }));
    expect(actOnFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
    await waitFor(() => expect(actOnFile).toHaveBeenCalledWith(target.id, false));
  });

  it("shows no response actions when the linked record is missing", async () => {
    mount(new DemoProtection("detected"), false, "c".repeat(32));
    await screen.findByText("This detection is no longer in the local file history.");
    expect(screen.queryByRole("button", { name: "Move file aside" })).toBeNull();
  });

  it("shows an empty or incomplete program preview without a stop action", async () => {
    const port = new DemoProtection("detected");
    vi.spyOn(port, "processPreview").mockResolvedValue({ planId: "d".repeat(32), matched: 0, unreadable: 2, limited: false });
    mount(port); fireEvent.click(await screen.findByRole("button", { name: "Check running programs" }));
    await screen.findByText(/Some programs could not be checked/);
    expect(screen.queryByRole("button", { name: "Confirm stop matched programs" })).toBeNull();
  });
  it("reads status without scanning or calling a model", async () => {
    const port = new DemoProtection(); const scan = vi.spyOn(port, "scan");
    const adapters = mount(port);
    expect(await screen.findByText("File checker status: Ready to check selected files.")).toBeTruthy();
    await screen.findByRole("button", { name: "Update detection rules" });
    expect(scan).not.toHaveBeenCalled(); expect(adapters.createExplainer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check files" }));
    await screen.findByText(/File check finished/);
    expect(scan).toHaveBeenCalledTimes(1); expect(scan).toHaveBeenCalledWith("downloads");
    expect(adapters.createExplainer).not.toHaveBeenCalled();
  });
  it("never offers a scan with missing or stale rules", async () => {
    mount(new DemoProtection("stale"));
    await screen.findByText(/Rules need an update/);
    expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("keeps the saved scope and checker evidence when the next folder changes", async () => {
    const port = new DemoProtection("busy");
    const saved = await port.status();
    vi.spyOn(port, "status").mockResolvedValue({ ...saved, busy: false, engine: { ...saved.engine, version: "1.6.0", databaseAt: new Date().toISOString() } });
    const scan = vi.spyOn(port, "scan");
    mount(port);
    const report = await screen.findByRole("region", { name: "Last file check" });
    const folder = screen.getByRole("combobox", { name: "Folder to check" });
    expect(folder.closest("details")).toBeNull();
    fireEvent.change(folder, { target: { value: "startup" } });
    expect(screen.getByText(/Look for known malware in Your start-up files/)).toBeTruthy();
    expect(within(report).getByText(/Folder: Downloads/)).toBeTruthy();
    expect(report.querySelector("time")?.dateTime).toBe(saved.lastScan?.finishedAt);
    expect(within(report).getByText("ClamAV 1.5.4")).toBeTruthy();
    expect(scan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check files" }));
    await waitFor(() => expect(scan).toHaveBeenCalledWith("startup"));
  });
  it("uses the recorded monitor folder rather than the current monitored folder", async () => {
    const port = new DemoProtection("monitor-folder");
    const value = await port.status();
    vi.spyOn(port, "status").mockResolvedValue({ ...value, monitor: { ...value.monitor, folder: "/Users/demo/Downloads/A different folder" } });
    const scan = vi.spyOn(port, "scan");
    mount(port);
    const report = await screen.findByRole("region", { name: "Last file check" });
    expect(within(report).getByText(/Folder: Downloads\/Selected folder\./)).toBeTruthy();
    expect(within(report).queryByText(/A different folder/)).toBeNull();
    expect(within(report).getByText("Monitored folder only.")).toBeTruthy();
    expect(scan).not.toHaveBeenCalled();
  });
  it.each([true, false])("shows matches that could not be saved even with no incident and licence=%s", async licensed => {
    const port = new DemoProtection("incident-capacity");
    const scan = vi.spyOn(port, "scan");
    const actOnFile = vi.spyOn(port, "act");
    mount(port, licensed);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "1 signature match could not be saved because the file alert history is full. Review Downloads with another security tool before opening files there.");
    expect(screen.queryByRole("button", { name: "Move file aside" })).toBeNull();
    expect(scan).not.toHaveBeenCalled();
    expect(actOnFile).not.toHaveBeenCalled();
  });
  it("keeps an earlier warning after a completed check in another scope", async () => {
    const port = new DemoProtection("historical-capacity");
    const scan = vi.spyOn(port, "scan");
    mount(port);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Earlier file check: 1 signature match could not be saved"));
    expect(screen.getByRole("button", { name: "View file check history" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Move file aside" })).toBeNull();
    expect(scan).not.toHaveBeenCalled();
  });
  it("opens and focuses setup requirements without starting a scan", async () => {
    const port = new DemoProtection("missing");
    const scan = vi.spyOn(port, "scan");
    mount(port);
    const setup = await screen.findByRole("button", { name: "Review setup requirements" });
    const options = document.getElementById(setup.getAttribute("aria-controls") ?? "") as HTMLDetailsElement;
    expect(options.open).toBe(false);
    expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(setup);
    await waitFor(() => expect(document.activeElement).toBe(options.querySelector("summary")));
    expect(options.open).toBe(true);
    expect(scan).not.toHaveBeenCalled();
  });
  it("requires confirmation for move and restore, with undo available without a licence", async () => {
    const port = new DemoProtection("detected");const action = vi.spyOn(port, "act");
    mount(port);
    await screen.findByRole("heading", { name: "Scanner test file detected" });
    fireEvent.click(screen.getByRole("button", { name: "Move file aside" }));
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
    await screen.findByText("Moved aside. The file is no longer at its original location.");
    expect(action).toHaveBeenCalledWith("a".repeat(32), false);
    cleanup();mount(port, false);
    fireEvent.click(await screen.findByRole("button", { name: "Put it back" }));
    const confirmation = screen.getByRole("group", { name: "Confirm restore" });
    expect(action).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm put back" }));
    await screen.findByText("The file was put back. Its detection record is kept.");
    expect(action).toHaveBeenCalledWith("a".repeat(32), true);
  });
  it("keeps move confirmation after failure and focuses the recorded outcome on success", async () => {
    const port = new DemoProtection("detected");
    const action = vi.spyOn(port, "act").mockRejectedValueOnce("destination_exists").mockImplementation((id, restore) => DemoProtection.prototype.act.call(port, id, restore));
    mount(port);
    fireEvent.click(await screen.findByRole("button", { name: "Move file aside" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("left both files where they were"));
    expect(screen.getByRole("group", { name: "Confirm file move" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
    const outcome = await screen.findByText("Moved aside. The file is no longer at its original location.");
    await waitFor(() => expect(document.activeElement).toBe(outcome));
    expect(action).toHaveBeenCalledTimes(2);
  });
  it("requires a fresh process preview after a failed stop consumes its plan", async () => {
    const port = new DemoProtection("detected");
    const preview = vi.spyOn(port, "processPreview")
      .mockResolvedValueOnce({ planId: "1".repeat(32), matched: 1, unreadable: 0, limited: false })
      .mockResolvedValueOnce({ planId: "2".repeat(32), matched: 1, unreadable: 0, limited: false });
    const stop = vi.spyOn(port, "processStop")
      .mockRejectedValueOnce("process_unavailable")
      .mockResolvedValueOnce({ checkedAt: new Date().toISOString(), matched: 1, noLongerRunning: 1, forced: 0, unverified: 0, remainingMatches: 0, unreadable: 0, limited: false, complete: true });
    mount(port);
    fireEvent.click(await screen.findByRole("button", { name: "Check running programs" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm stop matched programs" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("group", { name: "Review matched programs" })).toBeNull();
    const check = screen.getByRole("button", { name: "Check running programs" });
    await waitFor(() => expect(document.activeElement).toBe(check));
    fireEvent.click(check);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm stop matched programs" }));
    expect(preview).toHaveBeenCalledTimes(2);
    expect(stop.mock.calls.map(([plan]) => plan)).toEqual(["1".repeat(32), "2".repeat(32)]);
    await screen.findByRole("button", { name: "Check running programs" });
    expect(screen.queryByRole("group", { name: "Review matched programs" })).toBeNull();
  });
  it("keeps storage failures visible instead of drawing an empty detection list", async () => {
    const port = new DemoProtection();vi.spyOn(port, "status").mockRejectedValue("storage_invalid");mount(port);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("saved detection records"));
  });
  it("keeps monitoring opt-out available while a file check runs", async () => {
    const port=new DemoProtection();const value=await port.status();
    vi.spyOn(port,"status").mockResolvedValue({...value,busy:true,monitor:{enabled:true,running:true,coverageGap:false,lastError:null}});
    const watch=vi.spyOn(port,"watch");mount(port);
    const toggle=screen.getByRole("switch",{name:"Watch Downloads for file changes"});
    await waitFor(()=>expect((toggle as HTMLInputElement).disabled).toBe(false));fireEvent.click(toggle);
    await waitFor(()=>expect(watch).toHaveBeenCalledWith(false));
  });
  it("refuses a second scan while the native worker is busy", async () => {
    const port = new DemoProtection();const initial = await port.status();vi.spyOn(port, "status").mockResolvedValue({ ...initial, busy: true });
    const scan = vi.spyOn(port, "scan");mount(port);
    await screen.findByRole("button", { name: "Stop" });
    fireEvent.click(screen.getByRole("button", { name: "Check files" }));
    expect(scan).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

it("shows the saved partial stop result after an error and requires a fresh preview", async () => {
  const port = new DemoProtection("detected");
  const partial = { checkedAt: new Date().toISOString(), matched: 2, noLongerRunning: 1, forced: 1, unverified: 0, remainingMatches: 1, unreadable: 0, limited: false, complete: false };
  const completed = { ...partial, noLongerRunning: 2, remainingMatches: 0, complete: true };
  let current = await port.status();
  vi.spyOn(port, "status").mockImplementation(async () => current);
  const preview = vi.spyOn(port, "processPreview")
    .mockResolvedValueOnce({ planId: "1".repeat(32), matched: 2, unreadable: 0, limited: false })
    .mockResolvedValueOnce({ planId: "2".repeat(32), matched: 2, unreadable: 0, limited: false });
  const stop = vi.spyOn(port, "processStop")
    .mockImplementationOnce(async () => {
      current = { ...current, incidents: current.incidents.map((incident) => ({ ...incident, processCheck: partial })) };
      throw new Error("process_unavailable");
    })
    .mockResolvedValueOnce(completed);
  mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Check running programs" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm stop matched programs" }));
  const partialStatus = await screen.findByText(/Saved stop result is incomplete/);
  await waitFor(() => expect(document.activeElement).toBe(partialStatus));
  expect(screen.getByText(/1 of 2 matched programs no longer running/)).toBeTruthy();
  expect(screen.getByText(/1 matches remain/)).toBeTruthy();
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Some programs may already have stopped"));
  expect(screen.queryByRole("group", { name: "Review matched programs" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check running programs" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm stop matched programs" }));
  await waitFor(() => expect(stop).toHaveBeenCalledTimes(2));
  expect(preview).toHaveBeenCalledTimes(2);
  expect(stop.mock.calls.map(([plan]) => plan)).toEqual(["1".repeat(32), "2".repeat(32)]);
});

it("times out a lost status reply and reloads without starting a file action", async () => {
  const port = new DemoProtection();
  const saved = await port.status();
  const status = vi.spyOn(port, "status").mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(saved);
  const scan = vi.spyOn(port, "scan");
  vi.useFakeTimers();
  mount(port);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByRole("alert").textContent).toContain("file status request timed out");
  expect((screen.getByRole("button", { name: "Check files" }) as HTMLButtonElement).disabled).toBe(true);
  vi.useRealTimers();
  fireEvent.click(screen.getByRole("button", { name: "Reload file status" }));
  await screen.findByText("File checker status: Ready to check selected files.");
  expect(status).toHaveBeenCalledTimes(2);
  expect(scan).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("coalesces changed events during a slow read and displays the newer detection", async () => {
  const port = new DemoProtection("detected");
  const fresh = await port.status();
  let release!: (value: typeof fresh) => void;
  const slow = new Promise<typeof fresh>(resolve => { release = resolve; });
  const status = vi.spyOn(port, "status").mockReturnValueOnce(slow).mockResolvedValue(fresh);
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  mount(port);
  await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
  act(() => { changed(); changed(); changed(); });
  expect(status).toHaveBeenCalledTimes(1);
  await act(async () => { release({ ...fresh, incidents: [] }); await slow; });
  await screen.findByRole("heading", { name: "Scanner test file detected" });
  expect(status).toHaveBeenCalledTimes(2);
});

it("ignores a reply from a replaced protection adapter", async () => {
  const old = new DemoProtection("detected");
  const saved = await old.status();
  let release!: (value: typeof saved) => void;
  const slow = new Promise<typeof saved>(resolve => { release = resolve; });
  const oldStatus = vi.spyOn(old, "status").mockResolvedValueOnce(saved).mockReturnValue(slow);
  let oldChanged = () => {};
  const subscribeOld = old.subscribe.bind(old);
  vi.spyOn(old, "subscribe").mockImplementation(listener => {
    oldChanged = listener;
    return subscribeOld(listener);
  });
  const fresh = new DemoProtection();
  const freshSaved = await fresh.status();
  let releaseFresh!: (value: typeof saved) => void;
  const freshRead = new Promise<typeof saved>(resolve => { releaseFresh = resolve; });
  const freshStatus = vi.spyOn(fresh, "status").mockReturnValue(freshRead);
  const context = (port: ProtectionPort) => fakeContextValue({ adapters: fakeAdapters({ protection: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(true) });
  let oldDetectionAtSwitch: boolean | null = null;
  function ObserveSwitch({ port, children }: { port: ProtectionPort; children: ReactNode }) {
    useLayoutEffect(() => {
      if (port === fresh) oldDetectionAtSwitch = document.querySelector(".file-incident h3")?.textContent === "Scanner test file detected";
    }, [port]);
    return <>{children}</>;
  }
  const view = render(<AppContext.Provider value={context(old)}><ObserveSwitch port={old}><FileProtectionSection /></ObserveSwitch></AppContext.Provider>);
  await waitFor(() => expect(oldStatus).toHaveBeenCalledTimes(1));
  await screen.findByRole("heading", { name: "Scanner test file detected" });
  act(() => oldChanged());
  await waitFor(() => expect(oldStatus).toHaveBeenCalledTimes(2));
  view.rerender(<AppContext.Provider value={context(fresh)}><ObserveSwitch port={fresh}><FileProtectionSection /></ObserveSwitch></AppContext.Provider>);
  expect(oldDetectionAtSwitch).toBe(false);
  await waitFor(() => expect(freshStatus).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("heading", { name: "Scanner test file detected" })).toBeNull();
  await act(async () => { releaseFresh(freshSaved); await freshRead; });
  expect(screen.queryByRole("heading", { name: "Scanner test file detected" })).toBeNull();
  await act(async () => { release(saved); await slow; });
  expect(screen.queryByRole("heading", { name: "Scanner test file detected" })).toBeNull();
});

it("ignores a failed cancel reply from a replaced protection adapter", async () => {
  const old = new DemoProtection("busy");
  let rejectCancel!: (reason: unknown) => void;
  const cancellation = new Promise<void>((_resolve, reject) => { rejectCancel = reject; });
  vi.spyOn(old, "cancel").mockReturnValue(cancellation);
  const fresh = new DemoProtection();
  const context = (port: ProtectionPort) => fakeContextValue({ adapters: fakeAdapters({ protection: port }), license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(true) });
  const view = render(<AppContext.Provider value={context(old)}><FileProtectionSection /></AppContext.Provider>);
  fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
  view.rerender(<AppContext.Provider value={context(fresh)}><FileProtectionSection /></AppContext.Provider>);
  await screen.findByText("File checker status: Ready to check selected files.");
  await act(async () => { rejectCancel("storage_invalid"); await cancellation.catch(() => {}); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("File checker status: Status unavailable.")).toBeNull();
});

it("keeps a verified move outcome when reloading fails and never repeats it on reload", async () => {
  const port = new DemoProtection("detected");
  let saved = await port.status();
  let unreadable = false;
  vi.spyOn(port, "status").mockImplementation(async () => { if (unreadable) throw "storage_invalid"; return saved; });
  const action = vi.spyOn(port, "act").mockImplementation(async () => {
    const moved = { ...saved.incidents[0]!, state: "moved_aside" as const };
    saved = { ...saved, incidents: [moved] }; unreadable = true;
    return moved;
  });
  mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Move file aside" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm move" }));
  const outcome = await screen.findByText("Moved aside. The file is no longer at its original location.");
  await waitFor(() => expect(screen.queryByRole("group", { name: "Confirm file move" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(outcome));
  expect((screen.getByRole("button", { name: "Put it back" }) as HTMLButtonElement).disabled).toBe(true);
  unreadable = false;
  fireEvent.click(screen.getByRole("button", { name: "Reload file status" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect((screen.getByRole("button", { name: "Put it back" }) as HTMLButtonElement).disabled).toBe(false);
  expect(action).toHaveBeenCalledTimes(1);
});

it("keeps a completed scan report when the saved status reread fails", async () => {
  const port = new DemoProtection();
  const initial = await port.status();
  let unavailable = false;
  vi.spyOn(port, "status").mockImplementation(async () => { if (unavailable) throw "storage_invalid"; return initial; });
  const scan = { id: "f".repeat(32), scope: "downloads" as const, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), status: "completed" as const, filesSeen: 3, filesScanned: 3, skipped: 0, detections: 0, limited: false, engineVersion: "1.5.4", databaseAt: new Date().toISOString() };
  const runScan = vi.spyOn(port, "scan").mockImplementation(async () => { unavailable = true; return scan; });
  mount(port);
  const check = await screen.findByRole("button", { name: "Check files" });
  await waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(check);
  await waitFor(() => expect(runScan).toHaveBeenCalledOnce());
  expect(await screen.findByText(/File check finished\. 3 files checked\. 0 matches\. 0 skipped\./)).toBeTruthy();
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("saved detection records"));
});

it("keeps a successful rules update visible when the saved status reread fails", async () => {
  const port = new DemoProtection("stale");
  const initial = await port.status();
  let unavailable = false;
  vi.spyOn(port, "status").mockImplementation(async () => { if (unavailable) throw "storage_invalid"; return initial; });
  const updated = { ...initial.engine, stale: false, databaseAt: new Date().toISOString() };
  const update = vi.spyOn(port, "update").mockImplementation(async () => { unavailable = true; return updated; });
  mount(port);
  fireEvent.click(await screen.findByRole("button", { name: "Update detection rules" }));
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("File check options"));
  expect(await screen.findByText(/Rules dated:/)).toBeTruthy();
});

it("keeps the returned watch state when the saved status reread fails", async () => {
  const port = new DemoProtection(null, "running");
  const initial = await port.status();
  let unavailable = false;
  vi.spyOn(port, "status").mockImplementation(async () => { if (unavailable) throw "storage_invalid"; return initial; });
  const watch = vi.spyOn(port, "watch").mockImplementation(async enabled => { unavailable = true; return { ...initial.monitor, enabled, running: enabled }; });
  mount(port);
  const toggle = await screen.findByRole("switch", { name: "Watch Downloads for file changes" });
  await waitFor(() => expect((toggle as HTMLInputElement).checked).toBe(true));
  fireEvent.click(toggle);
  await waitFor(() => expect(watch).toHaveBeenCalledWith(false));
  await screen.findByRole("alert");
  await waitFor(() => expect((screen.getByRole("switch", { name: "Watch Downloads for file changes" }) as HTMLInputElement).checked).toBe(false));
});

it("blocks monitor, folder and rule changes while status is unavailable but allows turning off a known watch", async () => {
  const port = new DemoProtection("stale", "running");
  const saved = await port.status();
  let changed = () => {};
  vi.spyOn(port, "subscribe").mockImplementation(listener => { changed = listener; return () => {}; });
  let reads = 0;
  vi.spyOn(port, "status").mockImplementation(async () => { reads += 1; if (reads === 2) throw "storage_invalid"; return saved; });
  const watch = vi.spyOn(port, "watch");
  mount(port);
  await screen.findByText(/Downloads monitoring is paused\. Set up the file checker or update its detection rules to resume\./);
  act(() => changed());
  await screen.findByRole("alert");
  expect((screen.getByRole("button", { name: "Update detection rules" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("File check options"));
  expect((screen.getByRole("button", { name: "Choose folder inside Downloads" }) as HTMLButtonElement).disabled).toBe(true);
  const toggle = screen.getByRole("switch", { name: "Watch Downloads for file changes" }) as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  expect(toggle.disabled).toBe(false);
  fireEvent.click(toggle);
  await waitFor(() => expect(watch).toHaveBeenCalledWith(false));
});

it("labels process results as dated history and points to a current check", async () => {
  const port = new DemoProtection("detected");
  const saved = await port.status();
  const checkedAt = "2026-10-24T15:42:00Z";
  const report = { checkedAt, matched: 1, noLongerRunning: 1, forced: 0, unverified: 0, remainingMatches: 0, unreadable: 0, limited: false, complete: true };
  vi.spyOn(port, "status").mockResolvedValue({ ...saved, incidents: saved.incidents.map(incident => ({ ...incident, processCheck: report })) });
  const preview = vi.spyOn(port, "processPreview");
  mount(port);
  const outcome = await screen.findByText(/1 of 1 matched programs no longer running/);
  expect(outcome.textContent).toContain(`Saved stop result from ${new Date(checkedAt).toLocaleString()}`);
  expect(outcome.querySelector("time")?.getAttribute("dateTime")).toBe(checkedAt);
  expect(outcome.textContent).toContain("Check running programs for a current result.");
  expect(outcome.textContent).toContain("Programs can start again.");
  fireEvent.click(screen.getByRole("button", { name: "Check running programs" }));
  await waitFor(() => expect(preview).toHaveBeenCalledWith("a".repeat(32)));
});

it("keeps incomplete saved process wording when its timestamp is malformed", async () => {
  const port = new DemoProtection("detected");
  const saved = await port.status();
  const report = { checkedAt: "not-a-time", matched: 1, noLongerRunning: 0, forced: 0, unverified: 1, remainingMatches: 1, unreadable: 0, limited: false, complete: false };
  vi.spyOn(port, "status").mockResolvedValue({ ...saved, incidents: saved.incidents.map(incident => ({ ...incident, processCheck: report })) });
  mount(port);
  const outcome = await screen.findByText(/0 of 1 matched programs no longer running/);
  expect(outcome.textContent).toContain("Saved stop result is incomplete.");
  expect(outcome.textContent).toContain("Last saved result time unavailable");
  expect(outcome.textContent).toContain("Check running programs for a current result.");
  expect(outcome.textContent).not.toContain("Invalid Date");
  expect(outcome.querySelector("time")).toBeNull();
});
