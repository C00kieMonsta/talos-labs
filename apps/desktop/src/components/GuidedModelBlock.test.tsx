// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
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
    expect(block!.querySelector("button, a, input")).toBeNull();
    expect(block!.lastElementChild?.className).toBe("model-text");
  });

  it("names the provider in data-provider only, for every provider", () => {
    for (const provider of ["apple", "chatgpt", "claude_plan", "claude", "ollama"] as const) {
      const { container } = render(createElement(GuidedModelBlock, { text: "A line.", provider, className: "daily-brief" }));
      expect(container.querySelector("div.guided-model")?.getAttribute("data-provider")).toBe(provider);
      expect(container.textContent).toBe("A line.");
      cleanup();
    }
  });
});
