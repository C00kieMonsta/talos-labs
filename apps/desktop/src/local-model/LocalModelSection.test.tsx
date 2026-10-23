import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoLocalModel } from "./port";
import { LocalModelSection } from "./LocalModelSection";
afterEach(cleanup);
function mount(port: DemoLocalModel) {
  const adapters = fakeAdapters({ localModel: port });
  const context = fakeContextValue({ adapters, license: { status: "none" }, scanState: { kind: "idle", last: null }, gate: stubGate(true) });
  render(<AppContext.Provider value={context}><LocalModelSection /></AppContext.Provider>);
  return context;
}
describe("downloaded local model", () => {
  it("keeps the larger download separate from model and provider selection", async () => {
    const port = new DemoLocalModel(); const install = vi.spyOn(port, "install"); const select = vi.spyOn(port, "select"); const context = mount(port);
    fireEvent.change(await screen.findByLabelText(/Local model size/), { target: { value: "qwen_4b" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up local model" }));
    expect(install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download 2.74 GB" }));
    const use = await screen.findByRole("button", { name: "Use local model" });
    expect(install).toHaveBeenCalledWith("qwen_4b"); expect(select).not.toHaveBeenCalled();
    expect((await port.status()).selectedModel).toBe("qwen_2b"); expect(context.updateExplainer).not.toHaveBeenCalled();
    fireEvent.click(use);
    await waitFor(() => expect(select).toHaveBeenCalledWith("qwen_4b"));
    expect(select).toHaveBeenCalledWith("qwen_4b");
    expect(context.updateExplainer).toHaveBeenCalledWith({ provider: "local", aiEnabled: true });
  });
  it("downloads only after the size confirmation and changes provider only on Use", async () => {
    const port = new DemoLocalModel();const install = vi.spyOn(port, "install");const context = mount(port);
    fireEvent.click(await screen.findByRole("button", { name: "Set up local model" }));
    expect(install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download 1.28 GB" }));
    const use = await screen.findByRole("button", { name: "Use local model" });
    expect(install).toHaveBeenCalledTimes(1);expect(context.updateExplainer).not.toHaveBeenCalled();
    fireEvent.click(use);
    await waitFor(() => expect(context.updateExplainer).toHaveBeenCalledWith({ provider: "local", aiEnabled: true }));
  });
  it("does not select an invalid download", async () => {
    const port = new DemoLocalModel();vi.spyOn(port, "install").mockRejectedValue("integrity_failed");const context = mount(port);
    fireEvent.click(await screen.findByRole("button", { name: "Set up local model" }));
    fireEvent.click(screen.getByRole("button", { name: "Download 1.28 GB" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("expected hash"));
    expect(context.updateExplainer).not.toHaveBeenCalled();expect(screen.queryByRole("button", { name: "Use local model" })).toBeNull();
  });
});
