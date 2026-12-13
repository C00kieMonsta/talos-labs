import { describe, expect, it } from "vitest";
import { DEV_MACHINE, MACOS_CATALOG, buildOnDevicePrompt, evaluate, toExplainerContext } from "@talos/core";
import { DEFAULT_SETTINGS } from "../settings";
import { localInstructions, localPrompt } from "./local-prompt";
const report=evaluate(DEV_MACHINE,MACOS_CATALOG,{now:"2026-10-23T12:00:00Z",os:"macos"});
const context=toExplainerContext(report,MACOS_CATALOG,DEFAULT_SETTINGS.profile);
describe("small model context",()=>{
  it("keeps accepted failures distinct from unknown and review checks",()=>{
    const disk = context.findings.find(finding => finding.ruleId === "TL-MAC-001")!;
    for (const status of ["fail", "unknown", "review"] as const) {
      const input = { ...context, findings: [{ ...disk, status, accepted: true }] };
      const output = JSON.parse(localPrompt(buildOnDevicePrompt("chat",input,MACOS_CATALOG,{question:"anything critical?",history:[]}).text));
      expect(output.checks[0].status).toBe(status);
      expect(output.checks[0].leftAloneByUser).toBe(status === "fail");
      expect(output.criticalFailedRuleIds).toEqual(status === "fail" ? [disk.ruleId] : []);
      expect(output.checks[0].severity).toBe(status === "fail" ? "critical" : undefined);
      expect(output.checks[0].observation).toBe(status === "fail" ? "FileVault is off" : status === "unknown" ? "Could not check this setting." : "This setting needs review.");
      expect(JSON.stringify(output)).not.toContain("FileVault is on");
    }
  });
  it("uses observed problems and keeps only core-sanitised evidence",()=>{
    const built=buildOnDevicePrompt("chat",context,MACOS_CATALOG,{question:"Why encryption?",history:[]});
    const output=JSON.parse(localPrompt(built.text));
    expect(output.question).toBe("Why encryption?");
    expect(output.checks.find((row:{ruleId:string})=>row.ruleId==="TL-MAC-001").observation).toBe("FileVault is off");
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
