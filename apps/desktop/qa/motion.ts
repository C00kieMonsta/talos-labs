import type { Page } from "playwright-core";
import { DESKTOP_DIR, ensureServer, launchChrome, parseArgs } from "./harness";

/**
 * Motion smoke test (docs/design/DESIGN-PLAYFUL.md section 6). Runs the demo at pace 1 without the harness's unroll CSS,
 * reads each moment at its first frame and after its duration, then repeats it under reduced motion and expects the
 * resting frame at once. Exits 1 on any failure; progress goes to stderr.
 */

const STEP_TIMEOUT = 20_000;
const SIZE = { width: 1100, height: 760 } as const;
const DEV = "reset=1&fixture=dev-machine&onboarded=1&delay=0";
/** The chat's opening, the home once the launch check-up has landed (DESIGN-SIMPLE section 1). */
const OPENING = '.chat-app[data-label="opening"]';
/** The only animations allowed to run on an idle screen (the caret, the spinner, the skeleton shimmer). */
const IDLE_ALLOWED = new Set(["caret-blink", "spin", "shimmer"]);

type Mode = "motion" | "reduced";

interface Moment {
  readonly name: string;
  run(page: Page, baseUrl: string, mode: Mode): Promise<void>;
}

const PANEL_REASON = "the panel draws no disc; the cue bar is on the walk card and the chat card, measured by motion-msg-in";
const SKIPPED: readonly { name: string; reason: string }[] = [
  { name: "motion-done-disc", reason: PANEL_REASON },
  { name: "motion-cue-bar", reason: PANEL_REASON },
  { name: "motion-cue-bar-act", reason: PANEL_REASON },
  { name: "motion-fixed-count", reason: "the panel's counts are CountUp figures in the band, frozen by motionOff() under pace=0; the ring moments cover the count-up" },
];

function log(line: string): void {
  console.error(`[motion] ${line}`);
}

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(what);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function goto(page: Page, baseUrl: string, query: string): Promise<void> {
  await page.goto(`${baseUrl}/?${query}`);
}

/** A computed property of the first match, or its text when `prop` is "text". */
async function styleOf(page: Page, selector: string, prop: string, pseudo: string | null = null): Promise<string> {
  return page.evaluate(
    ({ selector, prop, pseudo }) => {
      const el = document.querySelector(selector);
      if (el === null) throw new Error(`no ${selector}`);
      if (prop === "text") return el.textContent ?? "";
      return getComputedStyle(el, pseudo ?? undefined).getPropertyValue(prop);
    },
    { selector, prop, pseudo },
  );
}

/** The same value, read inside the page on the first animation frame the element exists, so no round trip is lost. */
async function firstSight(page: Page, selector: string, prop: string, pseudo: string | null = null, timeout = STEP_TIMEOUT): Promise<string> {
  const handle = await page.waitForFunction(
    ({ selector, prop, pseudo }) => {
      const el = document.querySelector(selector);
      if (el === null) return null;
      if (prop === "text") return { value: el.textContent ?? "" };
      return { value: getComputedStyle(el, pseudo ?? undefined).getPropertyValue(prop) };
    },
    { selector, prop, pseudo },
    { polling: "raf", timeout },
  );
  const result = (await handle.jsonValue()) as { value: string } | null;
  return result === null ? "" : result.value;
}

/** Reduced motion either removes the animation or cuts it to 0.001 ms. */
function frozen(name: string, duration: string): boolean {
  return name === "none" || parseFloat(duration) < 0.01;
}

/** A transform at rest: none, or the identity that scale(1) computes to. */
function resting(transform: string): boolean {
  return transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)";
}

/** The vertical scale of a computed transform; 1 at rest. */
function scaleY(transform: string): number {
  if (transform === "none") return 1;
  const parts = transform.replace(/^matrix\(|\)$/g, "").split(",");
  return parseFloat(parts[3] ?? "1");
}

async function animationOf(page: Page, selector: string, pseudo: string | null = null): Promise<{ name: string; duration: string; delay: string }> {
  return {
    name: await styleOf(page, selector, "animation-name", pseudo),
    duration: await styleOf(page, selector, "animation-duration", pseudo),
    delay: await styleOf(page, selector, "animation-delay", pseudo),
  };
}

/** The home runs the paced launch check-up; the panel foot's "Full check-up" opens the Overview route, which draws the ring (DESIGN-HOME-V2 section 2). */
async function reachRing(page: Page, baseUrl: string): Promise<number> {
  await goto(page, baseUrl, DEV);
  await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
  await page.locator(".panel-foot button.guided-link").filter({ hasText: "Full check-up" }).click({ timeout: STEP_TIMEOUT });
  await page.locator("[role='meter']").waitFor({ timeout: 40_000 });
  return Number(await page.locator("[role='meter']").getAttribute("aria-valuenow"));
}

const ringFill: Moment = {
  name: "motion-ring-fill",
  async run(page, baseUrl, mode) {
    const final = await reachRing(page, baseUrl);
    const first = Number(await firstSight(page, ".score-meter-figure", "text"));
    if (mode === "motion") {
      check(first < final, `the ring figure reads ${first} on the first frame, expected under ${final}`);
      await sleep(950);
    } else {
      check(first === final, `the ring figure reads ${first} under reduced motion, expected ${final}`);
    }
    check(Number(await styleOf(page, ".score-meter-figure", "text")) === final, "the ring figure did not reach the score by 950 ms");
    check(Number(await page.locator("[role='meter']").getAttribute("aria-valuenow")) === final, "aria-valuenow moved during the fill");
  },
};

const ringReplay: Moment = {
  name: "motion-ring-replay",
  async run(page, baseUrl, mode) {
    const final = await reachRing(page, baseUrl);
    // The grade word's fade ends at --motion-fill plus --motion-base (1100 ms); the click comes after it, so the word is at rest when read.
    await sleep(1250);
    const gradeAnim = await animationOf(page, ".score-meter-grade");
    // Click inside the page and read the figure two frames later, before the round trip can hide the restart.
    const { after, sameGrade, gradeOpacity } = await page.evaluate(
      () =>
        new Promise<{ after: string; sameGrade: boolean; gradeOpacity: string }>((resolve) => {
          const grade = document.querySelector(".score-meter-grade");
          (document.querySelector("[role='meter']") as HTMLElement).click();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const now = document.querySelector(".score-meter-grade");
              resolve({ after: document.querySelector(".score-meter-figure")?.textContent ?? "", sameGrade: now === grade, gradeOpacity: now === null ? "" : getComputedStyle(now).opacity });
            }),
          );
        }),
    );
    if (mode === "motion") {
      check(Number(after) < final, `the ring figure reads ${after} after a click, expected under ${final}`);
      // The grade word stays (DESIGN-PLAYFUL 3.11): same node, visible, its fade-in not restarted.
      check(sameGrade, "the grade word was remounted by the replay");
      check(gradeOpacity === "1", `the grade word reads opacity ${gradeOpacity} after a click, expected 1`);
      const gradeAfter = await animationOf(page, ".score-meter-grade");
      check(gradeAfter.name === gradeAnim.name && gradeAfter.delay === gradeAnim.delay, "the grade word's animation changed on replay");
      await sleep(950);
    } else {
      check(Number(after) === final, `a click moved the ring figure to ${after} under reduced motion`);
    }
    check(Number(await styleOf(page, ".score-meter-figure", "text")) === final, "the replay did not reach the score by 950 ms");
    check(Number(await page.locator("[role='meter']").getAttribute("aria-valuenow")) === final, "aria-valuenow moved during the replay");
  },
};

/**
 * The inner span fades in on the first paint and again on a rating change, while the live region stays one node.
 * The demo flips calm to act now after `watch_flip_after`, so the crossfade itself is measured: the act span is a new
 * node still fading on its first frame, and the status element that took the probe is the one holding the new word.
 */
const watchStatus: Moment = {
  name: "motion-watch-status",
  async run(page, baseUrl, mode) {
    await page.goto(`${baseUrl}/watch.html?watch=calm&watch_flip=act_now&watch_flip_after=1500`);
    const status = ".watch-status[role='status']";
    const inner = `${status} > .watch-status-inner`;
    const first = await firstSight(page, inner, "animation-name");
    const anim = await animationOf(page, inner);
    if (mode === "motion") check(first === "fade-in" && anim.duration === "0.2s", `the status span runs ${first} over ${anim.duration}, expected fade-in over 0.2s`);
    else check(frozen(anim.name, anim.duration), `the status span fades under reduced motion (${anim.name} ${anim.duration})`);
    check((await styleOf(page, `${inner} .watch-status-word`, "text")) === "Nothing changed", "the calm word is not in the span");
    await page.evaluate(() => {
      (document.querySelector(".watch-status[role='status']") as HTMLElement).dataset.motionProbe = "same";
    });
    // The flip lands the act class on the live region and a fresh inner span under it; read that span on its first frame.
    const actInner = `${status}.watch-status-act > .watch-status-inner`;
    const flipOpacity = parseFloat(await firstSight(page, actInner, "opacity"));
    const flipAnim = await animationOf(page, actInner);
    if (mode === "motion") {
      check(flipAnim.name === "fade-in" && flipAnim.duration === "0.2s", `the act span runs ${flipAnim.name} over ${flipAnim.duration}, expected fade-in over 0.2s`);
      check(flipOpacity < 1, `the act span is at opacity ${flipOpacity} on its first frame, expected under 1`);
      await sleep(300);
    } else {
      check(frozen(flipAnim.name, flipAnim.duration), `the act span fades under reduced motion (${flipAnim.name} ${flipAnim.duration})`);
    }
    check(parseFloat(await styleOf(page, actInner, "opacity")) === 1, "the act span did not reach opacity 1 by 200 ms");
    check((await styleOf(page, `${actInner} .watch-status-word`, "text")) === "Act now", "the act word is not in the span");
    const same = await page.evaluate(() => (document.querySelector(".watch-status[role='status']") as HTMLElement | null)?.dataset.motionProbe === "same");
    check(same, "the status live region was remounted by the flip");
    check((await page.locator(inner).count()) === 1, "the status line holds one inner span");
  },
};

/** The spiral breathes only while a chat request runs (DESIGN-PLAYFUL 3.8): the chat home with the first partial held, then Stop. */
const breathe: Moment = {
  name: "motion-breathe",
  async run(page, baseUrl, mode) {
    await goto(page, baseUrl, `${DEV}&provider=chatgpt&ai=available&chat_first_partial=60000`);
    await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
    const band = "[data-testid='hero-spiral']";
    check((await page.locator(`${band}[data-writing='true']`).count()) === 0, "the spiral breathes before a request runs");
    await page.locator(".chat-composer textarea").fill("Why does the disk matter?");
    await page.locator(".chat-composer textarea").press("Enter");
    const first = await firstSight(page, `${band}[data-writing='true'] svg`, "animation-name");
    const anim = await animationOf(page, `${band} svg`);
    if (mode === "motion") check(first === "spiral-breathe" && anim.duration === "3s", `the spiral runs ${first} over ${anim.duration}, expected spiral-breathe over 3s`);
    else check(frozen(anim.name, anim.duration), `the spiral breathes under reduced motion (${anim.name} ${anim.duration})`);
    await page.locator(".chat-composer .chat-send[aria-label='Stop']").click({ timeout: STEP_TIMEOUT });
    await page.locator(`${band}[data-writing='true']`).waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    check((await animationOf(page, `${band} svg`)).name === "none", "the spiral keeps breathing after Stop");
  },
};

/**
 * The daily reading's arrival (DESIGN-PLAYFUL 3.10): on the chat's opening the word fades in over --motion-base and the clause
 * follows 100 ms later; on the Overview's card each bar grows once from the baseline over --motion-settle. The demo seeds a
 * calm 30-day history by default, so the line and the card are there without a param.
 */
const reading: Moment = {
  name: "motion-reading",
  async run(page, baseUrl, mode) {
    // The hardened fixture: the dev machine's urgent band drops the daily word (DESIGN-HOME-V2 section 2, the eyebrow), so the fade is read where the word is drawn.
    await goto(page, baseUrl, `${DEV.replace("fixture=dev-machine", "fixture=hardened")}`);
    // Polled from the load: a locator wait before it re-checks at 100 to 250 ms and would miss the 200 ms fade. The line sits in the panel's eyebrow now (DESIGN-HOME-V2 section 2).
    const line = ".panel-head p.eyebrow";
    const word = `${line} .daily-word`;
    const clause = `${line} .daily-clause`;
    const first = parseFloat(await firstSight(page, word, "opacity", null, 40_000));
    const wordAnim = await animationOf(page, word);
    const clauseAnim = await animationOf(page, clause);
    if (mode === "motion") {
      check(first < 1, `the daily word is at opacity ${first} on its first frame, expected under 1`);
      check(wordAnim.name === "fade-in" && wordAnim.duration === "0.2s", `the daily word runs ${wordAnim.name} over ${wordAnim.duration}, expected fade-in over 0.2s`);
      check(clauseAnim.name === "fade-in" && clauseAnim.delay === "0.1s", `the daily clause runs ${clauseAnim.name} after ${clauseAnim.delay}, expected fade-in after 0.1s`);
      await sleep(400);
    } else {
      check(frozen(wordAnim.name, wordAnim.duration), `the daily word fades under reduced motion (${wordAnim.name} ${wordAnim.duration})`);
      check(frozen(clauseAnim.name, clauseAnim.duration) && parseFloat(clauseAnim.delay) === 0, `the daily clause fades under reduced motion (${clauseAnim.name} ${clauseAnim.duration} after ${clauseAnim.delay})`);
      check(first === 1, `the daily word is at opacity ${first} under reduced motion, expected 1`);
    }
    check(parseFloat(await styleOf(page, word, "opacity")) === 1, "the daily word did not reach opacity 1 by 300 ms");
    check(parseFloat(await styleOf(page, clause, "opacity")) === 1, "the daily clause did not reach opacity 1 by 300 ms");
    check((await page.locator(`${line} button, ${line} a`).count()) === 0, "the daily line holds a control");
    check((await styleOf(page, word, "text")) === "Calm.", `the daily word reads "${await styleOf(page, word, "text")}", expected Calm.`);
    // The bars on the Overview's card: each rect is drawn at its final height and grows once; polled from the click for the same reason.
    await goto(page, baseUrl, DEV);
    await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
    await page.locator(".panel-foot button.guided-link").filter({ hasText: "Full check-up" }).click({ timeout: STEP_TIMEOUT });
    const bar = ".expert-grid .daily-card svg.daily-bars rect.daily-bar";
    const grow = await firstSight(page, bar, "transform", null, 40_000);
    const barAnim = await animationOf(page, bar);
    await page.locator("[role='meter']").waitFor({ timeout: STEP_TIMEOUT });
    if (mode === "motion") {
      check(barAnim.name === "bar-grow" && barAnim.duration === "0.6s", `the bars run ${barAnim.name} over ${barAnim.duration}, expected bar-grow over 0.6s`);
      check(scaleY(grow) < 1, `the first bar is at ${grow} on its first frame, expected a scaleY under 1`);
      await sleep(700);
    } else {
      check(barAnim.name === "none", `the bars grow under reduced motion (${barAnim.name})`);
      check(resting(grow), `the first bar is at ${grow} under reduced motion, expected none`);
    }
    const after = await styleOf(page, bar, "transform");
    check(resting(after), `the first bar rests at ${after}, expected none`);
    check((await page.locator(bar).count()) === 7, `the Overview's card draws ${await page.locator(bar).count()} bars, expected 7`);
  },
};

/* CHAT LINES region (DESIGN-HOME-V2 section 3): the turn's entrance, the dots and the caret, all frozen under reduced motion. */

/** The chat with the first partial held, so the person's turn and the dots stand still long enough to measure. */
async function sendHeld(page: Page, baseUrl: string): Promise<void> {
  await goto(page, baseUrl, `${DEV}&provider=chatgpt&ai=available&chat_first_partial=60000`);
  await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
  await page.locator(".chat-composer textarea").fill("Why does the disk matter?");
  await page.locator(".chat-composer textarea").press("Enter");
}

const msgIn: Moment = {
  name: "motion-msg-in",
  async run(page, baseUrl, mode) {
    await sendHeld(page, baseUrl);
    const first = await firstSight(page, ".msg-person", "animation-name");
    const anim = await animationOf(page, ".msg-person");
    if (mode === "motion") check(first === "msg-in" && anim.duration === "0.18s", `the person's turn runs ${first} over ${anim.duration}, expected msg-in over 0.18s`);
    else check(frozen(anim.name, anim.duration), `the person's turn enters under reduced motion (${anim.name} ${anim.duration})`);
    await page.locator(".chat-composer .chat-send[aria-label='Stop']").click({ timeout: STEP_TIMEOUT });
  },
};

const dots: Moment = {
  name: "motion-dots",
  async run(page, baseUrl, mode) {
    await sendHeld(page, baseUrl);
    const first = await firstSight(page, ".guided-model .dots i", "animation-name");
    const anim = await animationOf(page, ".guided-model .dots i");
    check((await page.locator(".guided-model .dots i").count()) === 3, "the dots are not three");
    if (mode === "motion") check(first === "bounce" && anim.duration === "1.2s", `the dots run ${first} over ${anim.duration}, expected bounce over 1.2s`);
    else check(frozen(anim.name, anim.duration), `the dots bounce under reduced motion (${anim.name} ${anim.duration})`);
    check((await page.locator(".guided-model .caret").count()) === 0, "a caret is drawn before the first word");
    await page.locator(".chat-composer .chat-send[aria-label='Stop']").click({ timeout: STEP_TIMEOUT });
  },
};

const caret: Moment = {
  name: "motion-caret",
  async run(page, baseUrl, mode) {
    await goto(page, baseUrl, `${DEV}&provider=chatgpt&ai=available`);
    await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
    await page.locator(".chat-composer textarea").fill("Why does the disk matter?");
    await page.locator(".chat-composer textarea").press("Enter");
    const first = await firstSight(page, ".guided-model .caret", "animation-name");
    const anim = await animationOf(page, ".guided-model .caret");
    check((await page.locator(".guided-model .dots").count()) === 0, "the dots survived the first word");
    if (mode === "motion") check(first === "caret-blink" && anim.duration === "1s", `the caret runs ${first} over ${anim.duration}, expected caret-blink over 1s`);
    else check(frozen(anim.name, anim.duration), `the caret blinks under reduced motion (${anim.name} ${anim.duration})`);
    await page.locator(".guided-model .caret").waitFor({ state: "detached", timeout: 40_000 });
  },
};

const MOMENTS: readonly Moment[] = [ringFill, ringReplay, watchStatus, breathe, reading, msgIn, dots, caret];

/** After 5 s idle on the opening only the caret, the spinner and the shimmer may still run; finished `both` animations stay listed but are not running. */
async function idle(page: Page, baseUrl: string): Promise<void> {
  await goto(page, baseUrl, DEV);
  await page.locator(OPENING).first().waitFor({ timeout: 40_000 });
  await sleep(5000);
  const running = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running")
      .map((a) => ("animationName" in a ? (a as { animationName: string }).animationName : "transitionProperty" in a ? `transition:${(a as { transitionProperty: string }).transitionProperty}` : a.id)),
  );
  const stray = running.filter((name) => !IDLE_ALLOWED.has(name));
  check(stray.length === 0, `animations still running on the idle opening: ${stray.join(", ")}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2), { port: 1430, out: `${DESKTOP_DIR}/qa/scratch` });
  const server = await ensureServer(args.port);
  const browser = await launchChrome();
  const failed: string[] = [];
  try {
    const context = await browser.newContext({ viewport: SIZE, colorScheme: "light", reducedMotion: "no-preference" });
    const page = await context.newPage();
    for (const moment of MOMENTS) {
      for (const mode of ["motion", "reduced"] as const) {
        await page.emulateMedia({ reducedMotion: mode === "reduced" ? "reduce" : "no-preference" });
        try {
          await moment.run(page, server.baseUrl, mode);
          log(`ok   ${moment.name} (${mode})`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failed.push(`${moment.name} (${mode}): ${message}`);
          log(`FAIL ${moment.name} (${mode}): ${message}`);
        }
      }
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    try {
      await idle(page, server.baseUrl);
      log("ok   idle home");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failed.push(`idle: ${message}`);
      log(`FAIL idle: ${message}`);
    }
    for (const skip of SKIPPED) log(`skip ${skip.name}: ${skip.reason}`);
  } finally {
    await browser.close();
    await server.stop();
  }
  if (failed.length > 0) {
    log(`${failed.length} failure(s)`);
    process.exit(1);
  }
  log("every moment measured");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
