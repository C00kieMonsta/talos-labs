import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoProtection } from "./port";
import { FileDetectionNotice } from "./FileDetectionNotice";
afterEach(cleanup);
it("keeps detection review reachable and refreshes after a verified move", async () => {
  const protection=new DemoProtection("detected");
  const context=fakeContextValue({adapters:fakeAdapters({protection}),license:{status:"none"},gate:stubGate(true),scanState:{kind:"idle",last:null}});
  render(<AppContext.Provider value={context}><FileDetectionNotice /></AppContext.Provider>);
  fireEvent.click(await screen.findByRole("button",{name:"Review file detections"}));
  expect(context.router.navigate).toHaveBeenCalledWith({name:"settings",section:"file-protection"});
  await protection.act("a".repeat(32),false);
  await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
});
