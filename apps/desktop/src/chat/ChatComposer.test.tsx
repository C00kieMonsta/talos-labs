// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CHAT_LIMITS } from "@talos/core";
import { CHAT, EXPLAIN } from "../guided/copy";
import { CHAT_NEAR_LIMIT, ChatComposer } from "./ChatComposer";
import type { ChatComposerProps } from "./ChatComposer";
import type { ChatComposer as ComposerState } from "./state";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(overrides: Partial<ChatComposerProps> = {}) {
  const props: ChatComposerProps = {
    state: { kind: "ready" },
    streaming: false,
    draft: null,
    onDraftConsumed: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onNavigate: vi.fn(),
    onNearLimit: vi.fn(),
    onEscape: vi.fn(),
    ...overrides,
  };
  render(createElement(ChatComposer, props));
  return props;
}

const field = () => screen.getByLabelText(CHAT.message) as HTMLTextAreaElement;

describe("ChatComposer", () => {
  it("coalesces wrapping-width changes outside ResizeObserver delivery and cancels retired work", () => {
    const callbacks: Array<() => void> = [];
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { callbacks.push(callback); }
      observe() {}
      disconnect() {}
    });
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frames.push(callback); return frames.length; });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    mount();
    const textarea = field();
    let width = 200;
    Object.defineProperty(textarea, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 72 });
    const initialHeight = textarea.style.height;

    callbacks[0]!();
    width = 300;
    callbacks[0]!();
    expect(request).toHaveBeenCalledTimes(1);
    expect(textarea.style.height).toBe(initialHeight);
    act(() => frames[0]!(0));
    expect(textarea.style.height).toBe("72px");
    callbacks[0]!();
    expect(request).toHaveBeenCalledTimes(1);

    width = 400;
    callbacks[0]!();
    expect(request).toHaveBeenCalledTimes(2);
    cleanup();
    expect(cancel).toHaveBeenCalledWith(2);
    callbacks[0]!();
    act(() => frames[1]!(0));
    expect(request).toHaveBeenCalledTimes(2);
    expect(textarea.style.height).toBe("72px");
  });

  it("restores an unsent draft on remount and reports edits and successful clearing", () => {
    const changed = vi.fn();
    mount({ initialText: "Keep this question", onTextChange: changed, onSend: () => false });
    expect(field().value).toBe("Keep this question");
    fireEvent.change(field(), { target: { value: "Keep the edited question" } });
    expect(changed).toHaveBeenLastCalledWith("Keep the edited question");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(field().value).toBe("Keep the edited question");
    cleanup();
    mount({ initialText: changed.mock.lastCall![0], onTextChange: changed });
    expect(field().value).toBe("Keep the edited question");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(changed).toHaveBeenLastCalledWith("");
    expect(field().value).toBe("");
  });

  it("Enter sends the trimmed draft and clears it; Shift+Enter adds a line; whitespace or punctuation alone cannot be sent", () => {
    const props = mount();
    for (const blank of ["   ", ",", "...", "!?", "\n\n"]) {
      fireEvent.change(field(), { target: { value: blank } });
      expect((screen.getByLabelText(CHAT.send) as HTMLButtonElement).disabled, JSON.stringify(blank)).toBe(true);
      fireEvent.keyDown(field(), { key: "Enter" });
      expect(props.onSend).not.toHaveBeenCalled();
    }
    fireEvent.change(field(), { target: { value: "ok" } });
    expect((screen.getByLabelText(CHAT.send) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(field(), { target: { value: "Why does the disk matter?" } });
    fireEvent.keyDown(field(), { key: "Enter", shiftKey: true });
    expect(props.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(props.onSend).toHaveBeenCalledWith("Why does the disk matter?");
    expect(field().value).toBe("");
  });

  it("Escape stops while streaming and otherwise asks for the newest headline; it never clears the draft", () => {
    const ready = mount();
    fireEvent.change(field(), { target: { value: "keep me" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(ready.onEscape).toHaveBeenCalledTimes(1);
    expect(ready.onStop).not.toHaveBeenCalled();
    expect(field().value).toBe("keep me");
    cleanup();
    const busy = mount({ state: { kind: "busy" }, streaming: true });
    expect(field().readOnly).toBe(true);
    expect(screen.getByLabelText(CHAT.stop)).not.toBeNull();
    expect(screen.queryByLabelText(CHAT.send)).toBeNull();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(busy.onStop).toHaveBeenCalledTimes(1);
  });

  it("shows the counter from 59 left, describes the field with it and says so once per crossing", () => {
    const props = mount();
    const max = CHAT_LIMITS.maxQuestionChars;
    fireEvent.change(field(), { target: { value: "a".repeat(max - CHAT_NEAR_LIMIT) } });
    expect(screen.queryByText("60 left")).toBeNull();
    expect(field().getAttribute("aria-describedby")).toBeNull();
    fireEvent.change(field(), { target: { value: "a".repeat(max - CHAT_NEAR_LIMIT + 1) } });
    const count = screen.getByText("59 left");
    expect(field().getAttribute("aria-describedby")).toBe(count.id);
    expect(props.onNearLimit).toHaveBeenCalledTimes(1);
    expect(props.onNearLimit).toHaveBeenCalledWith(59);
    fireEvent.change(field(), { target: { value: "a".repeat(max - 10) } });
    expect(props.onNearLimit).toHaveBeenCalledTimes(1);
    expect(field().maxLength).toBe(max);
  });

  it("replaces the field with the reason and its one link under a limit or a sign-out, and keeps Send hidden", () => {
    const limit: ComposerState = { kind: "limit", provider: "chatgpt", until: null };
    const props = mount({ state: limit });
    expect(screen.queryByLabelText(CHAT.message)).toBeNull();
    expect(screen.queryByLabelText(CHAT.send)).toBeNull();
    expect(screen.getByText(`${EXPLAIN.limit.chatgpt} ${EXPLAIN.limitBack}`)).not.toBeNull();
    cleanup();
    mount({ state: { kind: "signed_out", provider: "claude_plan" }, onNavigate: props.onNavigate });
    expect(document.querySelector(".chat-composer-state")?.textContent).toContain(EXPLAIN.signedOut.claude_plan);
    fireEvent.click(screen.getByText(EXPLAIN.signInAgain));
    expect(props.onNavigate).toHaveBeenCalledWith({ name: "connect", returnTo: { name: "home" } });
    cleanup();
    mount({ state: { kind: "did_not_answer", provider: "chatgpt" } });
    expect(screen.getByLabelText(CHAT.message)).not.toBeNull();
  });

  it("an IME's commit Enter does not send", () => {
    const props = mount();
    fireEvent.change(field(), { target: { value: "Why does the disk matter?" } });
    fireEvent.keyDown(field(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(field(), { key: "Enter", keyCode: 229 });
    expect(props.onSend).not.toHaveBeenCalled();
    expect(field().value).toBe("Why does the disk matter?");
  });

  it("hands focus to the limit line when the field it held goes, and back to the field when it returns; otherwise leaves focus alone", () => {
    const limit: ComposerState = { kind: "limit", provider: "chatgpt", until: null };
    const props = mount();
    field().focus();
    expect(document.activeElement).toBe(field());
    const { rerender } = render(createElement(ChatComposer, { ...props, state: limit }), { container: document.body.firstElementChild as HTMLElement });
    expect(document.activeElement?.classList.contains("chat-composer-state")).toBe(true);
    rerender(createElement(ChatComposer, { ...props, state: { kind: "ready" } }));
    expect(document.activeElement).toBe(field());
    cleanup();
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    mount({ state: limit });
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("takes a draft into the field once and grows to four rows at most", () => {
    const props = mount({ draft: "why does the disk matter" });
    expect(field().value).toBe("why does the disk matter");
    expect(props.onDraftConsumed).toHaveBeenCalledTimes(1);
    fireEvent.change(field(), { target: { value: "a\nb\nc\nd\ne\nf" } });
    expect(field().rows).toBe(4);
  });
});
