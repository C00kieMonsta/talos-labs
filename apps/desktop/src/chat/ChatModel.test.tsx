// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { MODEL_MARK_NAMES } from "../app/labels";
import { CHAT } from "../guided/copy";
import { ChatModel } from "./ChatModel";
import type { ChatMessage } from "./state";

afterEach(cleanup);

type Model = Extract<ChatMessage, { kind: "model" }>;

function model(overrides: Partial<Model> = {}): Model {
  return { id: "m1", kind: "model", at: 0, turnId: "t1", text: "", provider: "chatgpt", streaming: true, stillWaiting: false, outsideScope: false, ...overrides };
}

function draw(message: Model) {
  const { container } = render(createElement(ChatModel, { message }));
  return {
    caret: container.querySelector(".guided-model .caret"),
    writing: container.querySelector(".guided-model p.chat-meta.chat-writing"),
    stillWaiting: container.querySelector(".guided-model p.chat-meta:not(.chat-writing)"),
    badge: container.querySelector(".guided-model .chat-badge"),
    mark: container.querySelector(".guided-model > span.visually-hidden"),
    block: container.querySelector(".guided-model"),
  };
}

/* Invariants 2 and 5 (docs/DESIGN-CHAT-UI.md "A model turn"): the block's three states while a turn runs. */
describe("ChatModel", () => {
  it("streaming with no text draws the caret and the visible Writing line, no badge, no still-waiting line", () => {
    const view = draw(model());
    expect(view.caret).not.toBeNull();
    expect(view.writing?.textContent).toBe(CHAT.writing);
    expect(view.stillWaiting).toBeNull();
    expect(view.badge).toBeNull();
  });

  it("still waiting replaces the Writing line with the provider's line and keeps the caret", () => {
    const view = draw(model({ stillWaiting: true }));
    expect(view.caret).not.toBeNull();
    expect(view.writing).toBeNull();
    expect(view.stillWaiting?.textContent).toBe(CHAT.stillWaiting.chatgpt);
    expect(view.badge).toBeNull();
  });

  it("the first partial removes both lines, draws no badge, and keeps the caret at the end; the block names the provider in data-provider", () => {
    const view = draw(model({ text: "The disk" }));
    expect(view.caret).not.toBeNull();
    expect(view.writing).toBeNull();
    expect(view.stillWaiting).toBeNull();
    expect(view.badge).toBeNull();
    const done = draw(model({ text: "The disk matters.", streaming: false }));
    expect(done.caret).toBeNull();
    expect(done.badge).toBeNull();
    const { container } = render(createElement(ChatModel, { message: model({ text: "The disk matters.", streaming: false, provider: "apple" }) }));
    expect(container.querySelector(".guided-model")?.getAttribute("data-provider")).toBe("apple");
    expect(container.querySelector(".model-text")?.textContent).toBe("The disk matters.");
    expect(container.textContent).not.toContain("Not verified");
  });

  it("the hidden mark is the first child and names the model; the Writing and still-waiting lines follow it", () => {
    const waiting = draw(model());
    expect(waiting.block?.firstElementChild).toBe(waiting.mark);
    expect(waiting.mark?.textContent).toBe(MODEL_MARK_NAMES.chatgpt);
    expect(waiting.mark!.compareDocumentPosition(waiting.writing!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const still = draw(model({ stillWaiting: true, provider: "apple" }));
    expect(still.mark?.textContent).toBe(MODEL_MARK_NAMES.apple);
    expect(still.mark!.compareDocumentPosition(still.stillWaiting!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const done = draw(model({ text: "The disk matters.", streaming: false, provider: "claude_plan" }));
    expect(done.mark?.textContent).toBe(MODEL_MARK_NAMES.claude_plan);
    expect(done.block?.querySelectorAll("button, a, input").length).toBe(0);
  });

  it("the still-waiting line names the provider and never sits beside text", () => {
    expect(draw(model({ provider: "claude", stillWaiting: true })).stillWaiting?.textContent).toBe(CHAT.stillWaiting.claude_plan);
    expect(draw(model({ provider: "apple", stillWaiting: true })).stillWaiting?.textContent).toBe(CHAT.stillWaiting.apple);
    const withText = draw(model({ text: "The", stillWaiting: true }));
    // The reducer clears stillWaiting on every partial; a block with text and the flag is a reducer bug, so the view does not hide it.
    expect(withText.stillWaiting).not.toBeNull();
    expect(withText.writing).toBeNull();
  });
});
