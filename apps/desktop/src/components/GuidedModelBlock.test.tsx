// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { MODEL_MARK_NAMES } from "../app/labels";
import { GuidedModelBlock } from "./GuidedModelBlock";

afterEach(cleanup);

describe("GuidedModelBlock", () => {
  it("draws div.guided-model with the class, the text as text nodes only, and no badge; never a control", () => {
    const { container } = render(createElement(GuidedModelBlock, { text: "Your Mac goes out with you.\n\n<b>Not markup</b>", provider: "chatgpt", className: "guided-plan-brief" }));
    const block = container.querySelector("div.guided-model.guided-plan-brief");
    expect(block).not.toBeNull();
    const paragraphs = Array.from(block!.querySelectorAll(".model-text p")).map((p) => p.textContent);
    expect(paragraphs).toEqual(["Your Mac goes out with you.", "<b>Not markup</b>"]);
    expect(block!.querySelector("b")).toBeNull();
    expect(block!.querySelector("p.chat-badge")).toBeNull();
    expect(block!.textContent).not.toContain("Not verified");
    expect(block!.textContent).not.toContain("Written by");
    expect(block!.querySelector("button, a, input")).toBeNull();
    expect(block!.lastElementChild?.className).toBe("model-text");
  });

  it("the hidden mark is the first child and names the model, for every provider; data-provider names it for the harness", () => {
    for (const provider of ["apple", "chatgpt", "claude_plan", "claude", "ollama", "local_server"] as const) {
      const { container } = render(createElement(GuidedModelBlock, { text: "A line.", provider, className: "daily-brief" }));
      const block = container.querySelector("div.guided-model");
      expect(block?.getAttribute("data-provider")).toBe(provider);
      const mark = block?.firstElementChild;
      expect(mark?.tagName).toBe("SPAN");
      expect(mark?.className).toBe("visually-hidden");
      expect(mark?.textContent).toBe(MODEL_MARK_NAMES[provider]);
      expect(block?.querySelector(".model-text")?.textContent).toBe("A line.");
      cleanup();
    }
    expect(MODEL_MARK_NAMES).toEqual({ apple: "Apple Intelligence", chatgpt: "ChatGPT", claude_plan: "Claude", claude: "Claude", ollama: "a local model", local: "Qwen on this Mac", local_admin: "Local Admin on this Mac", local_server: "Your own model" });
  });
});
