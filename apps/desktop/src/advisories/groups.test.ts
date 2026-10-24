import { expect, it } from "vitest";
import { DemoAdvisories } from "./port";
import { groupFindings } from "./groups";

it("groups repeated advisories into one product action with distinct installation counts", async () => {
  const f = (await new DemoAdvisories("affected").status()).report!.findings[0]!;
  const findings = [f, { ...f, advisory: { ...f.advisory, id: "another-advisory" } }, { ...f, asset: { ...f.asset, version: "1.108.0", path: "/another/environment/METADATA" } }];
  const groups = groupFindings(findings);
  expect(groups).toHaveLength(1); expect(groups[0]?.installations).toBe(2);
  expect(groups[0]?.versions).toEqual(["1.107.0", "1.108.0"]);
  expect(groups[0]?.findings).toHaveLength(3);
});
it("keeps a verified malicious artifact distinct from a version match", async () => {
  const f = (await new DemoAdvisories("affected").status()).report!.findings[0]!;
  const groups = groupFindings([f, { ...f, advisory: { ...f.advisory, kind: "malicious_artifact" } }]);
  expect(groups).toHaveLength(2); expect(groups.map((g) => g.kind)).toContain("malicious_artifact");
});
