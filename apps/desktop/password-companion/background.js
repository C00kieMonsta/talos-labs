import { fillApprovedForm } from "./fill.js";

export function parsePairingCode(text) {
  const match = /^talos-password:\/\/127\.0\.0\.1:(\d{1,5})#([a-f0-9]{64})$/.exec(text.trim());
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) throw new Error("Copy a fresh pairing code from Talos.");
  return { port: Number(match[1]), token: match[2] };
}

async function request(path, body) {
  const { pairing } = await chrome.storage.session.get("pairing");
  if (!pairing) throw new Error("Pair with Talos first.");
  const response = await fetch(`http://127.0.0.1:${pairing.port}${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", credentials: "omit", redirect: "error",
    headers: { "X-Talos-Extension": chrome.runtime.id, Authorization: `Bearer ${pairing.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(response.status === 403 ? "Return to Talos and prepare this exact account again. Pair again if the session expired." : "Talos could not complete this action.");
  return response.json();
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !["pair", "status", "fill_login", "fill_change", "fill_submit", "disconnect"].includes(message?.action)) return false;
  (async () => {
    if (message.action === "pair") { await chrome.storage.session.set({ pairing: parsePairingCode(String(message.code)) }); return request("/status"); }
    if (message.action === "disconnect") { try { await request("/disconnect", {}); } finally { await chrome.storage.session.remove("pairing"); } return { disconnected: true }; }
    if (message.action === "status") return request("/status");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith("https://")) throw new Error("Open the approved HTTPS account website first.");
    const origin = new URL(tab.url).origin;
    const credentials = await request("/fill", { origin, submit: message.action === "fill_submit" });
    try {
      const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillApprovedForm, args: [credentials, message.action === "fill_login" ? "login" : message.action === "fill_submit" ? "change_submit" : "change"] });
      if (result?.result?.error) throw new Error(result.result.message);
      if (!result?.result) throw new Error("The form could not be filled. Refresh the page and try again.");
      return result.result;
    } finally {
      credentials.currentPassword = ""; credentials.replacementPassword = ""; credentials.username = "";
    }
  })().then(value => respond({ ok: true, value })).catch(error => respond({ ok: false, error: error instanceof Error ? error.message : "The action failed." }));
  return true;
});
