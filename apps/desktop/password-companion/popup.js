const message = document.getElementById("message");
async function call(action, extra = {}) {
  document.querySelectorAll("button").forEach(button => { button.disabled = true; });
  try {
    const response = await chrome.runtime.sendMessage({ action, ...extra });
    if (!response?.ok) throw new Error(response?.error || "Talos is not available.");
    return response.value;
  } finally { document.querySelectorAll("button").forEach(button => { button.disabled = false; }); document.getElementById("submit").disabled = !document.getElementById("approve-submit").checked; }
}
function display(status) {
  document.getElementById("pair").hidden = true; document.getElementById("connected").hidden = false;
  document.getElementById("origin").textContent = status.origin ? `Approved: ${(status.allowedOrigins || [status.origin]).join(", ")}` : "Choose Start assisted change for an account in Talos.";
  document.getElementById("login").disabled = !status.ready; document.getElementById("change").disabled = !status.ready;
}
document.getElementById("pair").addEventListener("submit", async event => {
  event.preventDefault(); const input = document.getElementById("code"); const code = input.value; input.value = "";
  try { display(await call("pair", { code })); message.textContent = "Paired with this Talos session."; } catch (error) { message.textContent = error.message; }
});
for (const [id, action] of [["login", "fill_login"], ["change", "fill_change"], ["submit", "fill_submit"]]) document.getElementById(id).addEventListener("click", async () => {
  if (action === "fill_submit" && !document.getElementById("approve-submit").checked) return;
  if (action === "fill_submit") document.getElementById("approve-submit").checked = false;
  try { const result = await call(action); message.textContent = result.message; } catch (error) { message.textContent = error.message; }
});
document.getElementById("disconnect").addEventListener("click", async () => { await call("disconnect"); location.reload(); });
call("status").then(display).catch(() => {});

document.getElementById("approve-submit").addEventListener("change", event => { document.getElementById("submit").disabled = !event.target.checked; });
