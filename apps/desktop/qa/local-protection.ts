import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";
const require=createRequire(import.meta.url);
async function main() {
  const args=parseArgs(process.argv.slice(2),{port:1518,out:"/tmp/talos-protection-browser"});await mkdir(args.out,{recursive:true});
  const server=await ensureServer(args.port);const browser=process.argv.includes("--webkit")?await webkit.launch({headless:true}):await launchChrome();const results:object[]=[];
  try {
    const page=await browser.newPage({reducedMotion:"reduce"});const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
    for(const scheme of ["light","dark"] as const) for(const width of [900,1100,1512]) {
      await page.emulateMedia({colorScheme:scheme});await page.setViewportSize({width,height:width===900?600:850});
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=1&provider=chatgpt&ai=available&fixture=dev-machine&delay=0&pace=0&file_scan=detected`);
      await page.getByRole("button",{name:"Review file detections",exact:true}).click();
      await page.locator("#file-protection").waitFor();
      assert.equal(await page.locator(".settings-section").count(),6);
      assert.equal(await page.locator("#advanced-settings").evaluate((node: HTMLDetailsElement) => node.open),false);
      assert.equal(await page.locator("#local-model").count(),0);
      for (const summary of ["Watch options and coverage", "File check options", "What Talos reads and keeps", "Version and build details"]) {
        assert.equal(await page.getByText(summary,{exact:true}).evaluate(node => (node.parentElement as HTMLDetailsElement).open),false);
      }
      await page.screenshot({path:join(args.out,`simple-settings-${scheme}-${width}.png`),fullPage:true});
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
      const menuWatch=page.locator('section[aria-labelledby="watch-heading"] .settings-group > label.toggle input').first();
      if(!await menuWatch.isChecked()) await menuWatch.check();
      await page.getByText("File check options",{exact:true}).click();
      await page.getByRole("button",{name:"Choose folder inside Downloads",exact:true}).click();
      await page.getByText("/Users/demo/Downloads/Selected folder",{exact:true}).waitFor();
      await page.getByRole("switch",{name:"Watch Downloads for file changes",exact:true}).check();
      await page.getByText("Downloads monitoring is running.",{exact:true}).waitFor();
      await page.getByRole("switch",{name:"Watch Downloads for file changes",exact:true}).uncheck();
      await page.getByRole("button",{name:"Use all Downloads",exact:true}).click();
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
      await page.screenshot({path:join(args.out,`settings-${scheme}-${width}.png`),fullPage:true});results.push({scheme,width,confirmedActions:true,monitorToggle:true,localSetup:true,seriousAxe:violations.length});
    }
    assert.deepEqual(errors,[]);await writeFile(join(args.out,"results.json"),JSON.stringify(results,null,2)+"\n");console.log(`${results.length} protection and local setup flows pass. No browser runtime errors.`);
  } finally {await browser.close();await server.stop();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
