import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoProtection } from "./port";
import { FileDetectionNotice } from "./FileDetectionNotice";
afterEach(cleanup);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount(port: DemoProtection) {
  const context=fakeContextValue({adapters:fakeAdapters({protection:port}),license:{status:"none"},gate:stubGate(true),scanState:{kind:"idle",last:null}});
  render(<AppContext.Provider value={context}><FileDetectionNotice /></AppContext.Provider>);
  return context;
}
function watchActions(port: DemoProtection) {
  return [vi.spyOn(port,"scan"), vi.spyOn(port,"watch"), vi.spyOn(port,"update"), vi.spyOn(port,"act"), vi.spyOn(port,"reveal"), vi.spyOn(port,"processPreview"), vi.spyOn(port,"processStop"), vi.spyOn(port,"cancel"), vi.spyOn(port,"watchFolder")];
}
function expectNoActions(actions: ReturnType<typeof watchActions>) { for (const action of actions) expect(action).not.toHaveBeenCalled(); }
it("keeps detection review reachable and refreshes after a verified move", async () => {
  const protection=new DemoProtection("detected");
  const context=mount(protection);
  fireEvent.click(await screen.findByRole("button",{name:"Review file detections"}));
  expect(context.router.navigate).toHaveBeenCalledWith({name:"settings",section:"file-protection"});
  await protection.act("a".repeat(32),false);
  await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
});
it("ignores an older successful status reply after a newer clean result", async () => {
  const protection=new DemoProtection("detected"); const detected=await protection.status();
  const old=deferred<typeof detected>(); const latest=deferred<typeof detected>();
  const status=vi.spyOn(protection,"status").mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  let changed=()=>{}; vi.spyOn(protection,"subscribe").mockImplementation((listener)=>{changed=listener;return()=>{changed=()=>{};};});
  const actions=watchActions(protection);
  mount(protection);
  await act(async()=>{await Promise.resolve();});
  await act(async()=>{changed();});
  expect(status).toHaveBeenCalledTimes(1);
  await act(async()=>{old.resolve(detected);await old.promise;});
  await waitFor(()=>expect(status).toHaveBeenCalledTimes(2));
  await act(async()=>{latest.resolve({...detected,incidents:[]});await latest.promise;});
  await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
  expectNoActions(actions);
});
it("does not let an older failed read replace a newer active detection", async () => {
  const protection=new DemoProtection("detected"); const detected=await protection.status();
  const old=deferred<typeof detected>(); const latest=deferred<typeof detected>();
  const status=vi.spyOn(protection,"status").mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  let changed=()=>{}; vi.spyOn(protection,"subscribe").mockImplementation((listener)=>{changed=listener;return()=>{changed=()=>{};};});
  const actions=watchActions(protection);
  mount(protection);
  await act(async()=>{await Promise.resolve();});
  await act(async()=>{changed();});
  await act(async()=>{old.reject(new Error("storage_invalid"));await old.promise.catch(()=>undefined);});
  await waitFor(()=>expect(status).toHaveBeenCalledTimes(2));
  await act(async()=>{latest.resolve(detected);await latest.promise;});
  expect(await screen.findByText("1 file detection needs review.")).toBeTruthy();
  expect(screen.getByText("1 file detection needs review.")).toBeTruthy();
  expect(screen.queryByText("I couldn't read the saved file detections.")).toBeNull();
  expectNoActions(actions);
});
it("ignores pending replies and unsubscribes after unmount", async () => {
  const protection=new DemoProtection("detected"); const detected=await protection.status();
  const pending=deferred<typeof detected>(); const status=vi.spyOn(protection,"status").mockReturnValue(pending.promise);
  let changed=()=>{}; vi.spyOn(protection,"subscribe").mockImplementation((listener)=>{changed=listener;return()=>{changed=()=>{};};});
  const actions=watchActions(protection);
  const {unmount}=render(<AppContext.Provider value={fakeContextValue({adapters:fakeAdapters({protection}),license:{status:"none"},gate:stubGate(true),scanState:{kind:"idle",last:null}})}><FileDetectionNotice /></AppContext.Provider>);
  await act(async()=>{await Promise.resolve();});
  unmount();
  await act(async()=>{changed();pending.resolve(detected);await pending.promise;});
  expect(status).toHaveBeenCalledOnce();expectNoActions(actions);
});
