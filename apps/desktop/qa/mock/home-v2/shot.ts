import { mkdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

/**
 * Renders the home v2 mock's states into docs/mocks/home-v2/<state>-<scheme>-<width>.png.
 *   cd apps/desktop && pnpm exec tsx qa/mock/home-v2/shot.ts
 * Launches Chrome the way qa/harness.ts does (channel "chrome", headless), sets the colour scheme per shot and always
 * captures the viewport, never the full page, so a 900x600 shot shows what fits at 900x600.
 */
const STATES = ["ready", "diagnosing", "result", "result-free", "result-unlock", "accept", "working", "done", "chat", "chat-writing", "chat-thinking", "no-ai", "watch"] as const;
const WIDE_STATES = new Set<string>(["result", "result-free", "chat", "chat-writing"]);
const CHAT_STATES = new Set<string>(["chat", "chat-writing", "chat-thinking", "no-ai", "watch"]);
const SCHEMES = ["light", "dark"] as const;
const BASE = { width: 1100, height: 700 };
const EXTRA = [
  { width: 900, height: 600 },
  { width: 1512, height: 900 },
];

async function main(): Promise<void> {
  const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
  const out = resolve(here, "../../../../../docs/mocks/home-v2");
  await mkdir(out, { recursive: true });
  const page_url = pathToFileURL(join(here, "index.html")).href;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const written: string[] = [];
  try {
    const context = await browser.newContext({ viewport: BASE, colorScheme: "light", deviceScaleFactor: 2 });
    const page = await context.newPage();
    for (const state of STATES) {
      const sizes = WIDE_STATES.has(state) ? [BASE, ...EXTRA] : [BASE];
      for (const scheme of SCHEMES) {
        for (const size of sizes) {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
          await page.goto(`${page_url}?s=${state}`, { waitUntil: "load" });
          await page.waitForTimeout(150);
          const file = join(out, `${state}-${scheme}-${size.width}.png`);
          await page.screenshot({ path: file, fullPage: false });
          // One primary per window (every .button-primary:not(.quiet) that is drawn), its bottom edge inside the window at every size;
          // the composer's bottom inside the window too (at 900 the chat foot is sticky, so it is never below the fold).
          const check = await page.evaluate((h) => {
            const primaries = Array.from(document.querySelectorAll(".button-primary:not(.quiet)")).map(function (el) { return el.getBoundingClientRect(); }).filter(function (r) { return r.height > 0; });
            const composer = document.querySelector(".composer.on")?.getBoundingClientRect() ?? null;
            return {
              primaries: primaries.length,
              primariesShown: primaries.filter(function (r) { return r.top >= 52 && r.bottom <= h; }).length,
              composerShown: composer !== null && composer.height > 0 && composer.top >= 52 && composer.bottom <= h,
            };
          }, size.height);
          const tag = `${state} ${scheme} ${size.width}`;
          if (check.primaries > 1) console.error(`[mock] warning: ${tag}: ${check.primaries} primaries are drawn`);
          if (check.primaries === 1 && check.primariesShown !== 1) console.error(`[mock] warning: ${tag}: the primary sits outside the ${size.height} window`);
          // At 900 the result states open at the top with the panel foot sticky; the composer is reached by scrolling. In the chat states it must be in view.
          if (!check.composerShown && (size.width >= 1100 || CHAT_STATES.has(state))) console.error(`[mock] warning: ${tag}: the composer sits outside the ${size.height} window`);
          written.push(file);
          console.log(relative(process.cwd(), file));
        }
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }
  console.error(`[mock] ${written.length} shots in ${out}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
