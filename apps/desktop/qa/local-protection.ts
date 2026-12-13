import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";
const require=createRequire(import.meta.url);
async function main() {
  const webkitRun=process.argv.includes("--webkit");
  const args=parseArgs(process.argv.slice(2),{port:webkitRun?1583:1582,out:webkitRun?"/tmp/talos-workspace-protection-webkit":"/tmp/talos-workspace-protection-chrome"});await mkdir(args.out,{recursive:true});
  const server=await ensureServer(args.port);const browser=process.argv.includes("--webkit")?await webkit.launch({headless:true}):await launchChrome();const results:object[]=[];
  try {
    const page=await browser.newPage({reducedMotion:"reduce"});const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
    for(const scheme of ["light","dark"] as const) for(const width of [900,1100,1512]) {
      await page.emulateMedia({colorScheme:scheme});await page.setViewportSize({width,height:width===900?600:850});
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=1&provider=chatgpt&ai=available&fixture=dev-machine&delay=0&pace=0&file_scan=detected`);
      await setDemoTheme(page, scheme);
      await page.getByRole("button",{name:"Review file detections",exact:true}).click();
      await page.locator("#file-protection").waitFor();
      assert.equal(await page.getByRole("button",{name:"Check files",exact:true}).isVisible(),true);
      assert.equal(await page.locator(".file-check-options").evaluate((node: HTMLDetailsElement) => node.open),false);
      assert.equal(await page.getByRole("switch",{name:"Watch Downloads for file changes"}).count(),0);
      const folder = page.getByRole("combobox", { name: "Folder to check" });
      await folder.selectOption("applications");
      assert.equal(await page.getByRole("region", { name: "Last file check" }).count(), 0);
      await page.getByRole("button", { name: "Check files", exact: true }).click();
      const report = page.getByRole("region", { name: "Last file check" });
      await report.getByText("File check finished. 3 files checked. 1 match. 0 skipped.", { exact: true }).waitFor();
      const savedAt = await report.locator("time").first().getAttribute("datetime");
      assert(savedAt !== null && Number.isFinite(Date.parse(savedAt)));
      await folder.selectOption("startup");
      assert.equal(await report.getByText(/Folder: Applications in your home folder/).isVisible(), true);
      assert.equal(await report.locator("time").first().getAttribute("datetime"), savedAt);
      await report.getByText("Check details", { exact: true }).click();
      await report.getByText("ClamAV 1.5.4", { exact: true }).waitFor();
      assert.equal(await report.getByText("Detection rules used", { exact: true }).isVisible(), true);
      await page.addScriptTag({path:require.resolve("axe-core/axe.min.js")});
      const reportViolations = await page.evaluate(async () => (await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe.run()).violations);
      assert.deepEqual(reportViolations, []);
      assert(await page.locator("#file-protection").evaluate(node => node.scrollWidth <= node.clientWidth), "file report overflow");
      await page.screenshot({path:join(args.out,`file-review-${scheme}-${width}.png`),fullPage:true});
      await page.getByRole("button",{name:"Check running programs",exact:true}).click();
      await page.getByRole("button",{name:"Confirm stop matched programs",exact:true}).click();
      await page.getByText(/1 of 1 matched programs no longer running/).waitFor();
      await page.getByRole("button",{name:"Move file aside",exact:true}).click();
      assert.equal(await page.getByRole("button",{name:"Confirm move",exact:true}).count(),1);
      await page.getByRole("button",{name:"Confirm move",exact:true}).click();
      await page.getByText("Moved aside. The file is no longer at its original location.",{exact:true}).waitFor();
      await page.getByRole("button",{name:"Put it back",exact:true}).click();
      await page.getByRole("button",{name:"Confirm put back",exact:true}).click();
      await page.getByText("The file was put back. Its detection record is kept.",{exact:true}).waitFor();
      await page.getByRole("tab",{name:"Watch",exact:true}).click();
      const menuWatch=page.getByRole("switch",{name:"Keep an eye on my Mac from the menu bar",exact:true});
      if(!await menuWatch.isChecked()) await menuWatch.check();
      await page.getByRole("button",{name:"File checker and monitored folder",exact:true}).click();
      await page.getByText("File check options",{exact:true}).click();
      await page.getByRole("button",{name:"Choose folder inside Downloads",exact:true}).click();
      await page.getByText("/Users/demo/Downloads/Selected folder",{exact:true}).waitFor();
      await page.getByRole("tab",{name:"Watch",exact:true}).click();
      const downloadsSwitch=page.getByRole("switch",{name:"Watch Downloads for file changes",exact:true});
      assert.equal(await downloadsSwitch.count(),1);
      if(await downloadsSwitch.getAttribute("aria-checked")!=="true") await downloadsSwitch.click();
      await page.getByText("Watching",{exact:true}).waitFor();
      await downloadsSwitch.click();
      await page.getByRole("button",{name:"File checker and monitored folder",exact:true}).click();
      await page.getByText("File check options",{exact:true}).click();
      await page.getByRole("button",{name:"Use all Downloads",exact:true}).click();
      await page.getByRole("navigation",{name:"Main navigation"}).getByRole("button",{name:"Settings",exact:true}).click();
      await page.locator("#advanced-settings").waitFor();
      assert.equal(await page.locator(".settings-section").count(),5);
      await page.locator("#advanced-settings > summary").click();
      await page.locator("#local-model summary").click();
      await page.getByRole("button",{name:"Set up local model",exact:true}).click();
      assert.equal(await page.getByRole("button",{name:"Use local model",exact:true}).count(),0);
      await page.getByRole("button",{name:"Download 1.28 GB",exact:true}).click();
      await page.getByRole("button",{name:"Use local model",exact:true}).click();
      await page.getByRole("button",{name:"In use",exact:true}).waitFor();
      await page.getByLabel(/Local model size/).selectOption("qwen_4b");
      await page.getByRole("button",{name:"Set up local model",exact:true}).click();
      await page.getByRole("button",{name:"Download 2.74 GB",exact:true}).click();
      await page.getByRole("button",{name:"Use local model",exact:true}).click();
      await page.getByRole("button",{name:"In use",exact:true}).waitFor();
      await page.addScriptTag({path:require.resolve("axe-core/axe.min.js")});
      const violations=await page.evaluate(async()=>{const value=await (window as unknown as {axe:{run():Promise<{violations:{id:string;impact:string|null}[]}>}}).axe.run();return value.violations.filter(item=>item.impact==="serious"||item.impact==="critical");});assert.deepEqual(violations,[]);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"horizontal overflow");
      await page.screenshot({path:join(args.out,`settings-${scheme}-${width}.png`),fullPage:true});results.push({scheme,width,savedScopedReport:true,reportAxe:reportViolations.length,confirmedActions:true,folderRoundTrip:true,macWatchAndDownloads:true,localModel2B4B:true,seriousAxe:violations.length});
    }
    for (const scheme of ["light", "dark"] as const) for (const fixture of ["monitor-folder", "monitor-changes", "monitor-long-folder", "legacy-scan"]) {
      const width = scheme === "light" ? 900 : 1512;
      await page.setViewportSize({ width, height: scheme === "light" ? 600 : 850 });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&file_scan=${fixture}`);
      await setDemoTheme(page, scheme);
      await page.getByRole("tab", { name: "Watch", exact: true }).click();
      await page.getByRole("button", { name: "File checker and monitored folder", exact: true }).click();
      const report = page.getByRole("region", { name: "Last file check" });
      await report.waitFor();
      if (fixture === "legacy-scan") {
        await report.getByText("Exact target not recorded.", { exact: true }).waitFor();
        assert.equal(await report.getByText(/^Folder:/).count(), 0);
      } else {
        await report.getByText(/Folder: Downloads\/Selected folder/).waitFor();
        await report.getByText(fixture === "monitor-changes" ? "Changed files only. This was not a full folder check." : "Monitored folder only.", { exact: true }).waitFor();
      }
      assert.equal(await report.getByText(/scan limit was reached/).count(), 0);
      assert.equal(await page.getByText("Checking file contents. You can leave this screen while I work.", { exact: true }).count(), 0);
      assert(await report.evaluate(node => node.scrollWidth <= node.clientWidth), "saved target report overflow");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "saved target page overflow");
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => (await (window as unknown as { axe: { run(): Promise<{ violations: { id: string }[] }> } }).axe.run()).violations);
      assert.deepEqual(violations, []);
      await report.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(args.out, `${fixture}-${scheme}-${width}.png`), fullPage: true });
      results.push({ fixture, scheme, width, savedTarget: true, axeViolations: violations.length });
    }
    assert.deepEqual(errors,[]);await writeFile(join(args.out,"results.json"),JSON.stringify(results,null,2)+"\n");console.log(`${results.length} protection, setup and saved-target flows pass. No browser runtime errors.`);
  } finally {await browser.close();await server.stop();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
