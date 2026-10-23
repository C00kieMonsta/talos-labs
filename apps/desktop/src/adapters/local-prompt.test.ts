import { describe, expect, it } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, buildOnDevicePrompt, evaluate, toExplainerContext } from "@talos/core";
import { DEFAULT_SETTINGS } from "../settings";
import { localInstructions, localPrompt } from "./local-prompt";
const report=evaluate(DEV_MACHINE,MACOS_CATALOG,{now:"2026-10-23T12:00:00Z",os:"macos"});
const context=toExplainerContext(report,MACOS_CATALOG,DEFAULT_SETTINGS.profile);
describe("small model context",()=>{
  it("uses observed problems and keeps only core-sanitised evidence",()=>{
    const built=buildOnDevicePrompt("chat",context,MACOS_CATALOG,{question:"Why encryption?",history:[]});
    const output=JSON.parse(localPrompt(built.text));
    expect(output.question).toBe("Why encryption?");
    expect(output.checks.find((row:{ruleId:string})=>row.ruleId==="TL-MAC-001").observation).toBe("Your disk is not locked");
    expect(output.catalog).toBeUndefined();expect(output.names).toBeUndefined();
    expect(output.context).toBeUndefined();expect(output.profile).toEqual(context.profile);
  });
  it("keeps the exact requested rule and rejects command authority in its instructions",()=>{
    const prompt=JSON.parse(localPrompt(buildOnDevicePrompt("explain",context,MACOS_CATALOG,{ruleId:"TL-MAC-001"}).text));
    expect(prompt.ruleId).toBe("TL-MAC-001");
    expect(localInstructions("explain")).toContain("Never say a setting was changed");
    expect(localInstructions("checkup")).toContain("Do not write stepLines");
  });
});
