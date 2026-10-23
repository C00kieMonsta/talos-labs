import { expect, it } from "vitest";
import { localOutputUsable } from "./local-output";
it("rejects the repetitive summary and wire text seen in native 2B evaluation",()=>{
  expect(localOutputUsable({summary:"The firewall is off. A shared folder has no password. A shared folder has no password."})).toBe(false);
  expect(localOutputUsable({answer:"Hello! I cover Mac security. relatedRuleIds: []"})).toBe(false);
  expect(localOutputUsable({answer:"You are not safe. Your Mac is vulnerable."})).toBe(false);
});
it("accepts short explanations without granting command authority",()=>{
  expect(localOutputUsable({answer:"Your firewall is off. It filters incoming connections when enabled.",relatedRuleIds:["TL-MAC-002"],outsideScope:false})).toBe(true);
});
