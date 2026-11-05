import type { Checkup, CheckupInput, ExplainOptions, ExplainerPort, ExplainerResult } from "@talos/core";

/** The checkup task on a port (docs/design/DESIGN-AI-PRESENCE.md section 6); a port built before the method existed answers not_configured. */
export function runCheckup(port: ExplainerPort, input: CheckupInput, options?: ExplainOptions<Checkup>): Promise<ExplainerResult<Checkup>> {
  const checkup = (port as Partial<Pick<ExplainerPort, "checkup">>).checkup;
  if (checkup === undefined) return Promise.resolve({ ok: false, reason: "not_configured" });
  return checkup.call(port, input, options);
}
