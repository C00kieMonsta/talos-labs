# Your own model

Talos can explain checks and answer questions with a model that runs on your own server. The server can run on this Mac or on another machine in your local network. Talos works with any server that offers the OpenAI-compatible chat API, such as Ollama, LM Studio, llama.cpp (`llama-server`), vLLM and Jan.

This provider needs no account and no Talos licence. Detection does not need it. Talos runs every check without a model.

## Connect a server

1. Start the server and load or download a model.
2. In Talos, open Settings, then Your AI, and choose Change.
3. Pick **Your own model**. Talos fills in a server that it finds on this Mac, or the address you used last.
4. Type the address if it is empty or wrong.
5. Enter a key only if your server asks for one. Talos never shows a stored key, so enter it again when you connect again.
6. Choose **Connect your model**. If the server lists more than one model, pick one and choose **Connect your model** again.

Talos then checks the server in three steps:

1. It reads the model list from `/models`.
2. It sends a one-token chat request. This request checks the key and the model, and it makes the server load the model. The first load can take a minute.
3. It saves the address and the model name. The key goes into the macOS Keychain. It never goes back to the app window.

Settings, then Your AI, shows the model and the address. **Disconnect** deletes the address, the model name and the key.

## Addresses

The usual addresses on this Mac are:

| Server | Address |
| --- | --- |
| Ollama | `http://127.0.0.1:11434` |
| LM Studio | `http://127.0.0.1:1234` |
| llama.cpp (`llama-server`) | `http://127.0.0.1:8080` |
| vLLM | `http://127.0.0.1:8000` |
| Jan | `http://127.0.0.1:1337` |

You can type an address with or without `/v1`. Talos adds `http://` when there is no scheme, and `/v1` when there is no path. It also accepts an address that ends in `/chat/completions` or `/models`. Names such as `my-server.local` work.

Talos sends requests only to addresses in these ranges:

- this Mac: `127.0.0.0/8` and `::1`
- private networks: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` and `fc00::/7`
- link-local: `169.254.0.0/16` and `fe80::/10`
- the shared range that Tailscale uses: `100.64.0.0/10`

Talos looks up the name again before each request and refuses a public address. It does not follow redirects and does not use a system proxy. It refuses addresses that contain a user name, a password or a query string.

## A server on another machine

A server must listen on the network, not only on `127.0.0.1`, before another Mac can reach it. For example:

```sh
# Ollama
OLLAMA_HOST=0.0.0.0 ollama serve

# llama.cpp
llama-server -m model.gguf --host 0.0.0.0 --port 8080 --api-key "$(openssl rand -hex 16)"
```

In LM Studio, turn on serving on the local network in the server settings.

Set a key on a shared network. With `http`, the key, the questions and the check summaries travel unencrypted on your network. An `https` address needs a certificate from a public certificate authority. Talos does not accept self-signed certificates.

## Arx

[Arx](https://arx.info/) is a small computer that runs open models on your local network. Its public documentation, read on 2026-12-20, describes web chat at `box.local`, Signal and Telegram links, and remote access through Tailscale. It does not describe an OpenAI-compatible API.

If your Arx box offers an OpenAI-compatible API, connect it like any other server, with an address such as `http://box.local:<port>/v1`. Otherwise, ask Arx support whether the box can offer one.

## What Talos sends

Talos sends your own model the same short prompts that it sends to on-device models. A prompt holds a summary of the Mac checks, your question and a short chat history. Mac checks omit file names, passwords and your Mac's name. Email review asks before it shares an excerpt.

Talos hides model names that point to cloud services. These are Ollama names with a `cloud` tag, such as `gpt-oss:120b-cloud`, and names that start with `claude-`. Talos cannot see what the server does with a request. If your server passes requests on to an online service, the prompts go there too.

## Thinking models

Talos asks the server to answer without a thinking phase. It sends `"chat_template_kwargs": {"enable_thinking": false}`. llama.cpp, vLLM and SGLang read this field. Other servers ignore it. If the server refuses the field with HTTP 400 or 422, Talos sends the request again without it.

A small thinking model can reason for thousands of tokens before a short answer. In a test on 2026-12-20, Qwen 3.5 2B in `llama-server` produced about 2,850 tokens in 16 seconds for a one-sentence answer. In one run it used its whole 8,192-token context and gave no answer. With thinking off, the same model answered in 31 to 37 tokens and about 0.2 seconds.

If answers are slow, or end with "This request exceeds the model's context limit", use an instruct model or turn thinking off in your server.

## Request details

- The first request asks for a JSON Schema with `response_format`. After HTTP 400 or 422, Talos asks for `json_object`, then for plain JSON with the schema in the prompt. It remembers the format that worked for the address.
- Talos reads a streamed reply or a single JSON reply. It takes the answer from `content` and ignores reasoning fields.
- The model list has a 3 second limit. The connect check has a 90 second limit. An answer has a 240 second limit and at most 8,192 tokens.
- The reply text is limited to 1 MiB. A streamed reply is limited to 16 MiB in total.

## Problems

| Message | What to check |
| --- | --- |
| Nothing answered at that address | The server is running, the port is right, and the server listens on the network for a remote address |
| That address doesn't offer an OpenAI-compatible API | The address points to the API, not to a web page, and the server has its OpenAI-compatible API turned on |
| The server has no local model to use | The server has a model that is downloaded or loaded, and the model is not a cloud model |
| The server refused the key | The key matches the server's key |
| Use an address on this Mac or your local network | The address is not a public address |

## For contributors

The provider is in [`apps/desktop/src-tauri/src/ai/local_server.rs`](../apps/desktop/src-tauri/src/ai/local_server.rs). A live test runs against a real server:

```sh
cd apps/desktop/src-tauri
TALOS_LOCAL_SERVER=http://127.0.0.1:11434/v1 CARGO_TARGET_DIR=target-check \
  cargo test --lib -- --ignored live_local_server --nocapture
```

Set `TALOS_LOCAL_MODEL` to pick a model. Set `TALOS_LOCAL_KEY` for a server that needs a key. With a key, the test also checks that a wrong key is refused. The test never writes to the Keychain.
