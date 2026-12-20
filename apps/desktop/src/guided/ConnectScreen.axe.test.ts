import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import type { AiConnectController } from "../scan/ai-connect";
import { StatefulProvider, fakeAdapters, fakeConnectController, fakeContextValue } from "../app/testing";
import { ConnectScreen } from "./ConnectScreen";
import { markInteracted } from "./StepFrame";
import { CONNECT } from "./copy";
import { stubGate } from "../app/gate.testing";

const require = createRequire(import.meta.url);
const axe = require("axe-core") as { run(ctx: Element, opts: object): Promise<{ violations: { id: string }[] }> };

afterEach(cleanup);

const RULES = ["nested-interactive", "button-name", "heading-order", "label", "aria-allowed-attr", "aria-allowed-role", "aria-valid-attr-value", "aria-required-children", "list", "listitem"];

function renderConnect(overrides: Partial<AiConnectController> = {}) {
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: stubGate(false), scanState: { kind: "idle", last: null } });
  const connect = fakeConnectController({
    offered: { chatgpt: false, claude_plan: true, apple: true, local_admin: true },
    connectable: true,
    useLocalServer: async () => ({ state: "choose_model", baseUrl: "http://127.0.0.1:11434/v1", models: ["qwen3.5:9b", "gemma4:12b"] }),
    ...overrides,
  });
  return render(createElement(StatefulProvider, { value, connect }, createElement(ConnectScreen)));
}

describe("ConnectScreen accessibility", () => {
  it("has labelled radios in a named radiogroup, one h1, one primary and no nested interactive element; focus lands on the headline", async () => {
    markInteracted();
    const { container } = renderConnect();
    const result = await axe.run(container, { runOnly: RULES });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    expect(container.querySelectorAll("h1").length).toBe(1);
    expect(container.querySelectorAll(".button-primary").length).toBe(1);
    expect(container.querySelectorAll("[role='radiogroup']").length).toBe(1);
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("labels every field of the own-model form, with its model list open", async () => {
    markInteracted();
    const { container } = renderConnect({ offered: { chatgpt: false, claude_plan: false, apple: false, local_server: true } });
    await screen.findByLabelText(CONNECT.localServer.address);
    fireEvent.click(screen.getByRole("button", { name: CONNECT.primary.local_server }));
    await screen.findByLabelText(CONNECT.localServer.model);
    const result = await axe.run(container, { runOnly: RULES });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    expect(container.querySelectorAll(".button-primary").length).toBe(1);
  });

  it("keeps the connecting and failed screens clean, with the spinner line as a status", async () => {
    for (const stage of [
      { kind: "starting", provider: "claude_plan" },
      { kind: "fetching", provider: "claude_plan" },
      { kind: "waiting", provider: "chatgpt" },
      { kind: "done", provider: "chatgpt" },
      { kind: "failed", provider: "claude_plan", outcome: "plan_not_eligible" },
    ] as const) {
      const { container } = renderConnect({ stage });
      const result = await axe.run(container, { runOnly: RULES });
      expect(result.violations.map((v) => v.id)).toEqual([]);
      expect(container.querySelectorAll("h1").length).toBe(1);
      if (stage.kind === "starting" || stage.kind === "fetching" || stage.kind === "waiting") expect(container.querySelector(".guided-connect-status")?.getAttribute("role")).toBe("status");
      if (stage.kind === "fetching") expect(container.querySelectorAll("button").length).toBe(0);
      cleanup();
    }
  });
});
