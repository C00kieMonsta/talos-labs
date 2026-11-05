import { describe, expect, it } from "vitest";
import { buildRecipe } from "@talos/core";
import { ACTIVITY, BATCH, CHAT, END, FISHY, FIX, PERMISSION, QUESTION, RECIPE, SHOW, WATCH } from "../guided/copy";
import { guidedFor } from "../guided/plan";
import { cardContent, cardFor, cardHeadline, narrowedBatch, recipeSeed, seedForStep, severityOf, stepForIntent, watchCard, writeUpCard } from "./cards";
import { ACT_ITEM, allowedFor, allowedForBatch, planFor, planForBatch, stepById } from "./testing";

const PLAN = planFor(true);
const ALLOWED = allowedFor(PLAN, true);
/** The dev machine has no batch since V1 runs no admin command; the batch cases read the batch machine. */
const BATCH_PLAN = planForBatch(true);
const BATCH_ALLOWED = allowedForBatch(BATCH_PLAN, true);
const FACTS = { noticedTime: "14:32" };

describe("cards", () => {
  it("seedForStep maps every step kind and carries the highest severity", () => {
    expect(seedForStep(stepById(BATCH_PLAN, "batch")).card).toMatchObject({ kind: "batch", ruleId: null });
    expect(seedForStep(stepById(PLAN, "fix:TL-MAC-032")).card).toMatchObject({ kind: "fix", ruleId: "TL-MAC-032" });
    expect(seedForStep(stepById(PLAN, "show:TL-MAC-001")).card).toMatchObject({ kind: "show", ruleId: "TL-MAC-001", severity: "critical" });
    expect(seedForStep(stepById(PLAN, "permission:full_disk_access")).card.kind).toBe("permission");
    expect(seedForStep(stepById(planFor(false), "paywall")).card.kind).toBe("lock");
    expect(severityOf(["TL-MAC-011", "TL-MAC-002"])).toBe("high");
    expect(severityOf([])).toBeNull();
  });

  it("cardFor re-checks the live allow-lists: an item that left allowed draws nothing, and show_list draws rows only", () => {
    expect(cardFor({ kind: "fix_batch", ruleId: null }, BATCH_PLAN, BATCH_ALLOWED)?.card.kind).toBe("batch");
    expect(cardFor({ kind: "show_where", ruleId: "TL-MAC-001" }, PLAN, ALLOWED)?.step?.id).toBe("show:TL-MAC-001");
    expect(cardFor({ kind: "show_where", ruleId: "TL-MAC-001" }, PLAN, { ...ALLOWED, show: [] })).toBeNull();
    expect(cardFor({ kind: "fix_batch", ruleId: null }, BATCH_PLAN, { ...BATCH_ALLOWED, batch: [] })).toBeNull();
    // The dev machine's allowed.batch is empty, so a batch intent draws nothing there.
    expect(cardFor({ kind: "fix_batch", ruleId: null }, PLAN, ALLOWED)).toBeNull();
    expect(cardFor({ kind: "fix_rule", ruleId: "TL-MAC-032" }, PLAN, ALLOWED)?.step?.id).toBe("fix:TL-MAC-032");
    expect(cardFor({ kind: "show_list", ruleId: null }, PLAN, ALLOWED)).toBeNull();
    expect(cardFor({ kind: "explain_rule", ruleId: "TL-MAC-026" }, PLAN, ALLOWED)?.card).toMatchObject({ kind: "explain", ruleId: "TL-MAC-026", severity: "medium" });
    expect(cardFor({ kind: "open_watch", ruleId: null }, PLAN, ALLOWED)?.card.kind).toBe("watch");
  });

  it("the chooser cards: 022 opens its pane, the 029 passphrase form, the 026 question; no fix card has a meta line", () => {
    const share = cardContent(seedForStep(stepById(PLAN, "show:TL-MAC-022")), FACTS);
    expect(share.primary).toBe(SHOW.button);
    expect(share.link).toBe(SHOW.later);
    expect(share.meta).toBeNull();
    const fix = cardContent(seedForStep(stepById(PLAN, "fix:TL-MAC-032")), FACTS);
    expect(fix.primary).toBe(guidedFor("TL-MAC-032").verb);
    expect(fix.link).toBe(FIX.later);
    expect(fix.meta).toBeNull();
    const key = cardContent({ card: { kind: "fix", ruleId: "TL-MAC-029", ruleIds: ["TL-MAC-029"], severity: "high" }, step: { id: "fix:TL-MAC-029:/k", kind: "fix", ruleId: "TL-MAC-029", choice: { kind: "ssh_key", path: "/Users/alice/.ssh/id_ed25519" }, passphrase: true }, item: null }, FACTS);
    expect(key.passphrase).toBe(true);
    expect(key.primary).toBeNull();
    expect(key.keyPath).toBe("/Users/alice/.ssh/id_ed25519");
    expect(key.meta).toBeNull();
    const backup = cardContent(seedForStep(stepById(PLAN, "show:TL-MAC-026")), FACTS);
    expect(backup.primary).toBe(QUESTION.yes);
    expect(backup.link).toBe(QUESTION.no);
    expect(backup.body).toContain(QUESTION.ask);
  });

  it("batch, show, permission, lock and watch cards carry the guided strings and one primary each", () => {
    const batch = cardContent(seedForStep(stepById(BATCH_PLAN, "batch")), FACTS);
    expect(batch.headline).toMatch(/^I can fix \d things for you now\.$/);
    expect(batch.body).toBeNull();
    expect(batch.meta).toBeNull();
    expect(batch.primary).toBe(BATCH.button);
    expect(batch.list.length).toBeGreaterThan(1);
    const show = cardContent(seedForStep(stepById(PLAN, "show:TL-MAC-001")), FACTS);
    expect(show.primary).toBe("Open FileVault settings");
    expect(show.body).toContain(SHOW.lead);
    expect(show.explainRuleId).toBe("TL-MAC-001");
    const permission = cardContent(seedForStep(stepById(PLAN, "permission:full_disk_access")), FACTS);
    expect(permission.headline).toBe(PERMISSION.title);
    expect(permission.primary).toBe(PERMISSION.button);
    const watch = cardContent(watchCard(ACT_ITEM), FACTS);
    expect(watch.headline).toBe("Act now: a new program started running on its own");
    expect(watch.body).toBe(FISHY.noticed.body.replace("{time}", "14:32"));
    expect(watch.meta).toBe(WATCH.sourceAct);
    expect(watch.primary).toBe(FISHY.noticed.primary);
    expect(watch.link).toBe(FISHY.noticed.link);
    expect(cardContent(watchCard(ACT_ITEM), { ...FACTS, noticedTime: null }).body).toBe(CHAT.noticedNoTime);
    // Once the fishy flow ran after the change was noticed, the act card stops offering it and keeps its link.
    const closed = cardContent(watchCard(ACT_ITEM), { ...FACTS, fishyClosed: true });
    expect(closed.primary).toBeNull();
    expect(closed.link).toBe(FISHY.noticed.link);
    const look = { ...watchCard(ACT_ITEM), rating: "look" as const };
    expect(cardContent(look, FACTS).primary).toBe(WATCH.showMe);
    const reviewedLook = cardContent(look, { ...FACTS, fishyClosed: true });
    expect(reviewedLook.primary).toBeNull();
    expect(reviewedLook.link).toBe(CHAT.lookLink);
    expect(cardContent(watchCard(null), FACTS).primary).toBe(WATCH.checkNow);
  });
});

/* AGENT part B region: the five kinds (docs/design/DESIGN-AGENT.md 2f, 2g, 2h). */
describe("cards: the agent intents", () => {
  it("remind_rule, close_watch and investigate draw no card; what_if draws the rule's step or a Details card; write_up its own card", () => {
    const agent = { ...ALLOWED, kinds: [...ALLOWED.kinds, "investigate" as const, "close_watch" as const], investigate: ["sig.persistence_new" as const] };
    expect(cardFor({ kind: "remind_rule", ruleId: "TL-MAC-001", signalId: null, when: "tomorrow" }, PLAN, agent)).toBeNull();
    expect(cardFor({ kind: "close_watch", ruleId: null, signalId: null, when: null }, PLAN, agent)).toBeNull();
    expect(cardFor({ kind: "investigate", ruleId: null, signalId: "sig.persistence_new", when: null }, PLAN, agent)).toBeNull();
    expect(cardFor({ kind: "what_if", ruleId: "TL-MAC-001", signalId: null, when: null }, PLAN, ALLOWED)?.step?.id).toBe("show:TL-MAC-001");
    expect(cardFor({ kind: "what_if", ruleId: "TL-MAC-002", signalId: null, when: null }, PLAN, ALLOWED)?.step?.id).toBe("show:TL-MAC-002");
    expect(cardFor({ kind: "what_if", ruleId: "TL-MAC-013", signalId: null, when: null }, BATCH_PLAN, BATCH_ALLOWED)?.card.kind).toBe("batch");
    expect(cardFor({ kind: "what_if", ruleId: "TL-MAC-005", signalId: null, when: null }, PLAN, { ...ALLOWED, whatIf: [...ALLOWED.whatIf, "TL-MAC-005"] })?.card).toMatchObject({ kind: "details", ruleId: "TL-MAC-005" });
    expect(cardFor({ kind: "what_if", ruleId: "TL-MAC-001", signalId: null, when: null }, PLAN, { ...ALLOWED, whatIf: [] })).toBeNull();
    const writeUp = cardFor({ kind: "write_up", ruleId: null, signalId: null, when: null }, PLAN, ALLOWED);
    expect(writeUp).toEqual({ card: { kind: "write_up", ruleId: null, ruleIds: [], severity: null }, step: null, item: null });
  });

  it("the write-up card: the chip's headline, the lead, the Copy it primary, no link and no Explain", () => {
    const content = cardContent({ ...writeUpCard("Talos Labs check-up, 17 October"), text: "Talos Labs check-up, 17 October" }, FACTS);
    expect(content.headline).toBe(ACTIVITY.chips.writeUp);
    expect(content.body).toBe(ACTIVITY.writeUp.lead);
    expect(content.primary).toBe(ACTIVITY.writeUp.copy);
    expect(content.link).toBeNull();
    expect(content.explainRuleId).toBeNull();
    expect(cardHeadline(writeUpCard())).toBe(ACTIVITY.chips.writeUp);
  });
});

/* Iteration 5 section 8: the recipe card over the plan's batch step. */
describe("cards: the recipe", () => {
  const BATCH_STEP = stepById(BATCH_PLAN, "batch");
  const IDS = BATCH_STEP.kind === "batch" ? BATCH_STEP.ruleIds : [];

  it("stepForIntent returns the plan's own batch step narrowed to the recipe's ids, never a synthetic step", () => {
    expect(IDS).toEqual(["TL-MAC-013", "TL-MAC-032"]);
    const step = stepForIntent({ kind: "fix_recipe", ruleId: null, ruleIds: [IDS[1]!, "TL-MAC-022"] }, BATCH_PLAN);
    expect(step).toMatchObject({ id: "batch", kind: "batch", ruleIds: [IDS[1]] });
    expect(narrowedBatch(BATCH_PLAN, [])).toMatchObject({ id: "batch", ruleIds: [] });
    expect(narrowedBatch(planForBatch(false), IDS)).toBeNull();
    expect(narrowedBatch(PLAN, IDS)).toBeNull();
  });

  it("cardFor draws the recipe as a batch card: every allowed.batch id a row, the model's ids ticked, 022 under later as a pane; nothing once no id is batchable", () => {
    const seed = cardFor({ kind: "fix_recipe", ruleId: null, ruleIds: [IDS[1]!, "TL-MAC-022"] }, BATCH_PLAN, BATCH_ALLOWED);
    expect(seed?.card).toMatchObject({ kind: "batch", ruleId: null, ruleIds: IDS });
    expect(seed?.recipe?.ticked).toEqual([IDS[1]]);
    expect(seed?.recipe?.document).toMatchObject({ source: "model", run: [IDS[1]] });
    expect(seed?.recipe?.document.later).toContainEqual({ ruleId: "TL-MAC-022", reason: "settings_link" });
    expect(seed?.step).toMatchObject({ id: "batch", ruleIds: [IDS[1]] });
    expect(cardFor({ kind: "fix_recipe", ruleId: null, ruleIds: [IDS[1]!] }, BATCH_PLAN, { ...BATCH_ALLOWED, batch: [] })).toBeNull();
    const app = buildRecipe(BATCH_PLAN, BATCH_ALLOWED, { reportId: BATCH_PLAN.reportId }, null);
    expect(recipeSeed(app, BATCH_PLAN, BATCH_ALLOWED.batch)?.recipe?.ticked).toEqual(IDS);
    expect(recipeSeed({ ...app, run: [] }, BATCH_PLAN, BATCH_ALLOWED.batch)).toBeNull();
  });

  it("the recipe content: the authored headline, a checkbox row per id with its tick, no meta line, a choice or a passphrase under then, the foot; the plain batch keeps its list and has no body", () => {
    const seed = recipeSeed(buildRecipe(BATCH_PLAN, BATCH_ALLOWED, { reportId: BATCH_PLAN.reportId }, { kind: "fix_recipe", ruleId: null, ruleIds: [IDS[0]!] }), BATCH_PLAN, BATCH_ALLOWED.batch)!;
    const content = cardContent(seed, FACTS);
    expect(content.headline).toBe(RECIPE.title);
    expect(cardHeadline(seed)).toBe(RECIPE.title);
    expect(content.checklist.map((r) => [r.ruleId, r.ticked])).toEqual(IDS.map((id) => [id, id === IDS[0]]));
    expect(content.checklist.map((r) => r.text)).toEqual(IDS.map((id) => guidedFor(id).headline));
    expect(content.list).toEqual([]);
    expect(content.body).toBeNull();
    expect(content.meta).toBeNull();
    // Every later entry on this plan is a pane, the permission or by hand, so nothing is asked about under then.
    expect(content.later).toEqual([]);
    expect(content.foot).toBe(ACTIVITY.recipe.rest);
    const asked = cardContent({ ...seed, recipe: { ...seed.recipe!, document: { ...seed.recipe!.document, later: [{ ruleId: "TL-MAC-025", reason: "needs_choice" }, { ruleId: "TL-MAC-029", reason: "needs_passphrase" }] } } }, FACTS);
    expect(asked.later).toEqual([guidedFor("TL-MAC-025").headline, guidedFor("TL-MAC-029").headline]);
    expect(asked.foot).toBe(ACTIVITY.recipe.rest);
    expect(content.primary).toBe(BATCH.button);
    expect(content.link).toBe(BATCH.later);
    // No later entry at all: no foot and no then rows.
    const bare = cardContent({ ...seed, recipe: { ...seed.recipe!, document: { ...seed.recipe!.document, later: [] } } }, FACTS);
    expect(bare.foot).toBeNull();
    expect(bare.later).toEqual([]);
    // A show step under later draws the foot but no then row: only a choice or a passphrase is asked about.
    const shows = cardContent({ ...seed, recipe: { ...seed.recipe!, document: { ...seed.recipe!.document, later: [{ ruleId: "TL-MAC-001", reason: "settings_link" }] } } }, FACTS);
    expect(shows.foot).toBe(ACTIVITY.recipe.rest);
    expect(shows.later).toEqual([]);
    const plain = cardContent(seedForStep(BATCH_STEP), FACTS);
    expect(plain.checklist).toEqual([]);
    expect(plain.list).toEqual(IDS.map((id) => guidedFor(id).headline));
    expect(plain.body).toBeNull();
    expect(plain.meta).toBeNull();
  });

  it("a details card for a rule that passes now reads the done line, never the why; the primary is still Details", () => {
    const seed = { card: { kind: "details" as const, ruleId: "TL-MAC-001" as const, ruleIds: ["TL-MAC-001" as const], severity: "critical" as const }, step: null, item: null };
    expect(cardContent(seed, FACTS)).toMatchObject({ headline: guidedFor("TL-MAC-001").headline, body: guidedFor("TL-MAC-001").why, primary: END.details });
    expect(cardContent(seed, { ...FACTS, passing: true })).toMatchObject({ headline: guidedFor("TL-MAC-001").headline, body: CHAT.staleDone, primary: END.details });
  });
});
