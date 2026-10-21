import { it } from "vitest";
import { guidedFor } from "../guided/plan";
import { acceptMatches } from "./accept-grammar";
import { planForBatch } from "./testing";
it("probe", () => {
  for (const id of ["TL-MAC-013", "TL-MAC-032", "TL-MAC-002", "TL-MAC-022", "TL-MAC-010"] as const) console.log("HL", id, guidedFor(id).headline, "|", guidedFor(id).verb);
  for (const t of ["leave airdrop alone", "leave the screen saver alone", "leave the screensaver alone", "leave the screen lock alone", "leave airdrop and the screen saver alone"]) console.log("ACC", t, acceptMatches(t, planForBatch(true)));
});
