import { Channel, invoke } from "@tauri-apps/api/core";

type HttpEvent = { kind: "headers"; status: number; request_id: string | null; retry_after?: string | null } | { kind: "data"; bytes: number[] } | { kind: "done" };

/** Native networking avoids WebKit CORS failures. The host supplies its own credential. */
export const nativeChatGptFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const endpoint = url === "https://api.openai.com/v1/responses" ? "responses" : url === "https://api.openai.com/v1/models" ? "models" : null;
  if (endpoint === null || (endpoint === "responses" && init?.method !== "POST")) throw new Error("invalid_input");
  const id = crypto.randomUUID().replace(/-/g, "");
  const signal = init?.signal;
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
  return new Promise<Response>((resolve, reject) => {
    let stream: ReadableStreamDefaultController<Uint8Array>;
    let ended = false;
    let headersSeen = false;
    const cancel = () => { void invoke("chatgpt_http_cancel", { id }).catch(() => undefined); };
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; }, cancel() { ended = true; cancel(); cleanup(); } });
    const cleanup = () => signal?.removeEventListener("abort", abort);
    const fail = (reason: unknown) => {
      if (ended) return;
      ended = true;
      cleanup();
      const error = new Error(typeof reason === "string" ? reason : "network");
      if (headersSeen) stream.error(error); else { reject(error); void body.cancel(); }
    };
    const abort = () => { cancel(); fail("cancelled"); };
    const events = new Channel<HttpEvent>();
    events.onmessage = (event) => {
      if (ended) return;
      if (event.kind === "headers" && !headersSeen) {
        headersSeen = true;
        const headers = new Headers();
        if (event.request_id) headers.set("x-request-id",event.request_id);
        if (event.retry_after) headers.set("retry-after",event.retry_after);
        resolve(new Response(body, { status: event.status, headers }));
      } else if (event.kind === "data") stream.enqueue(Uint8Array.from(event.bytes));
      else if (event.kind === "done") { ended = true; cleanup(); stream.close(); }
    };
    signal?.addEventListener("abort", abort, { once: true });
    void invoke("chatgpt_http", { id, endpoint, body: typeof init?.body === "string" ? init.body : null, events }).catch(fail);
  });
};
