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
const anchorCache = new Map();

function withoutCode(text) {
  return text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
}

function anchors(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const result = new Set();
  const text = withoutCode(readFileSync(file, "utf8"));
  for (const match of text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const heading = match[1].replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "");
    const base = heading.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\-\s]/gu, "").replace(/\s/g, "-");
    let slug = base;
    let suffix = 0;
    while (result.has(slug)) slug = `${base}-${++suffix}`;
    result.add(slug);
  }
  for (const match of text.matchAll(/<a\s+[^>]*(?:id|name)=["']([^"']+)["'][^>]*>/g)) result.add(match[1]);
  anchorCache.set(file, result);
  return result;
}

for (const file of files) {
  const text = withoutCode(readFileSync(file, "utf8"));
  for (const match of text.matchAll(/!?\[[^\]\n]*\]\(<?([^\s)>]+)>?(?:\s+"[^"\n]*")?\)/g)) {
    if (/^[a-z][a-z\d+.-]*:/i.test(match[1])) continue;
    const [target, fragment] = match[1].split("#");
    const path = target ? resolve(dirname(file), decodeURIComponent(target)) : file;
    try {
      statSync(path);
      if (fragment && extname(path) === ".md" && !anchors(path).has(decodeURIComponent(fragment))) {
        failures.push(`${relative(root, file)}: ${match[1]} (heading not found)`);
      }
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
