import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [];

function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) collect(path);
    else if (extname(path) === ".md") files.push(path);
  }
}

collect(resolve(root, "docs"));
for (const name of [
  "readme.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md",
  "apps/desktop/README.md", "apps/desktop/qa/README.md",
  "apps/desktop/brand/mineral/README.md", "apps/desktop/password-companion/README.md",
]) files.push(resolve(root, name));

const failures = [];
for (const file of files) {
  const text = readFileSync(file, "utf8").replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
  for (const match of text.matchAll(/!?\[[^\]\n]*\]\(<?([^\s)>]+)>?(?:\s+"[^"\n]*")?\)/g)) {
    const target = match[1].split("#")[0];
    if (!target || /^[a-z][a-z\d+.-]*:/i.test(target)) continue;
    const path = resolve(dirname(file), decodeURIComponent(target));
    try {
      statSync(path);
    } catch {
      failures.push(`${relative(root, file)}: ${target}`);
    }
  }
}

if (failures.length) {
  console.error(`Broken local documentation links (${failures.length}):\n${failures.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log(`Documentation links checked: ${files.length} Markdown files.`);
}
