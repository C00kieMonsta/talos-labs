#!/usr/bin/env node
// Writes apps/desktop/public/third-party-notices.txt from cargo metadata and pnpm's licence list.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = "apps/desktop/src-tauri/Cargo.toml";
const output = resolve(root, "apps/desktop/public/third-party-notices.txt");
// The shipped app is universal, so both architectures count.
const platforms = ["aarch64-apple-darwin", "x86_64-apple-darwin"];
const pnpmArgs = ["licenses", "list", "--prod", "--json", "--filter", "@talos/desktop", "--filter", "@talos/core"];
const LICENCE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i;

function run(cmd, args) {
  return execFileSync(cmd, args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

function cargoMetadata(platform) {
  const base = ["metadata", "--format-version", "1", "--locked", "--filter-platform", platform, "--manifest-path", manifest];
  try {
    return JSON.parse(run("cargo", [...base, "--offline"]));
  } catch {
    return JSON.parse(run("cargo", base));
  }
}

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// Every licence-like file directly in a package folder, by name.
function licenceTexts(dir, explicit) {
  const files = new Set();
  if (explicit) files.add(resolve(dir, explicit));
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (LICENCE_FILE.test(name) && statSync(full).isFile()) files.add(full);
    }
  }
  return [...files].map(readText).filter((t) => t !== null && t.trim().length > 0);
}

// Trailing spaces and blank-line runs do not make a text distinct.
function normalise(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const components = [{
  kind: "Native local model runtime", name: "llama.cpp", version: "b8390 (b6c83aad55a4ce17ec96fced7770cd1be8758193)",
  licence: "MIT and bundled dependency licences", url: "https://github.com/ggml-org/llama.cpp",
  note: "Static completion runner. Metal embedded, network transports disabled. Model weights are optional and separately downloaded.", authors: "The ggml authors",
  texts: [readFileSync(resolve(root, "apps/desktop/local-ai/licenses/upstream-notices.txt"), "utf8")],
}];

// Rust: crates reached from the app over normal dependencies, on either architecture.
const packages = new Map();
const nodes = new Map();
let rootId = null;
for (const platform of platforms) {
  const meta = cargoMetadata(platform);
  rootId = meta.resolve.root;
  for (const p of meta.packages) packages.set(p.id, p);
  for (const node of meta.resolve.nodes) {
    const deps = nodes.get(node.id) ?? new Set();
    for (const dep of node.deps) {
      if (dep.dep_kinds.some((k) => k.kind === null)) deps.add(dep.pkg);
    }
    nodes.set(node.id, deps);
  }
}
const seen = new Set([rootId]);
const queue = [rootId];
while (queue.length > 0) {
  for (const dep of nodes.get(queue.shift()) ?? []) {
    if (!seen.has(dep)) {
      seen.add(dep);
      queue.push(dep);
    }
  }
}
seen.delete(rootId);
for (const id of seen) {
  const p = packages.get(id);
  const dir = dirname(p.manifest_path);
  components.push({
    kind: "Rust crate",
    name: p.name,
    version: p.version,
    licence: p.license ?? (p.license_file ? "see licence text" : "not stated"),
    url: p.repository ?? p.homepage ?? "",
    note: p.source === null ? "vendored copy in apps/desktop/src-tauri/vendor, with local changes" : "",
    authors: (p.authors ?? []).map((a) => a.replace(/\s*<[^>]*>/, "")).join(", "),
    texts: licenceTexts(dir, p.license_file),
  });
}

// JavaScript: production dependencies of the app and core.
const listed = JSON.parse(run("pnpm", pnpmArgs));
for (const entries of Object.values(listed)) {
  for (const e of entries) {
    if (e.name.startsWith("@talos/")) continue;
    e.versions.forEach((version, i) => {
      const dir = e.paths[i] ?? e.paths[0];
      components.push({
        kind: "npm package",
        name: e.name,
        version,
        licence: e.license ?? "not stated",
        url: e.homepage ?? "",
        note: "",
        authors: typeof e.author === "string" ? e.author : "",
        texts: dir ? licenceTexts(dir, null) : [],
      });
    });
  }
}

// The standard texts for a package that ships no licence file; MPL-2.0 and Apache-2.0 come from another package's copy.
const MIT = (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const BSD3 = (holder) => `BSD 3-Clause License

Copyright (c) ${holder}

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
const ZLIB = (holder) => `zlib License

Copyright (c) ${holder}

This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.`;
const SHARED = {
  "MPL-2.0": /^Mozilla Public License,? Version 2\.0/,
  "Apache-2.0": /^Apache License\s*\n\s*Version 2\.0, January 2004/,
};
const sharedText = (id) => {
  const pattern = SHARED[id];
  if (pattern === undefined) return null;
  for (const c of components) for (const t of c.texts) if (pattern.test(normalise(t).replace(/^\s+/gm, ""))) return t;
  return null;
};
const standardText = (id, holder) => {
  if (id === "MIT") return MIT(holder);
  if (id === "BSD-3-Clause") return BSD3(holder);
  if (id === "Zlib") return ZLIB(holder);
  return sharedText(id);
};
// One alternative of an OR expression is enough, MIT first; every part of an AND is needed.
const PREFERENCE = ["MIT", "Apache-2.0", "Zlib", "BSD-3-Clause", "MPL-2.0"];
for (const c of components) {
  if (c.texts.length > 0) continue;
  const alternatives = c.licence.replace(/[()]/g, "").split(/\s+OR\s+|\//).map((a) => a.split(/\s+AND\s+/).map((x) => x.trim()));
  alternatives.sort((a, b) => Math.max(...a.map((x) => PREFERENCE.indexOf(x) >>> 0)) - Math.max(...b.map((x) => PREFERENCE.indexOf(x) >>> 0)));
  const holder = c.authors || `the ${c.name} authors`;
  for (const ids of alternatives) {
    const texts = ids.map((id) => standardText(id, holder));
    if (texts.every((t) => t !== null)) {
      c.texts = texts;
      c.standard = true;
      break;
    }
  }
  if (c.texts.length === 0) process.stderr.write(`warning: no licence text for ${c.name} ${c.version} (${c.licence})\n`);
}

components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }) || a.kind.localeCompare(b.kind));

// Each distinct text once, numbered in the order the sorted list first uses it.
const textIndex = new Map();
const textUsers = [];
for (const c of components) {
  c.refs = [];
  for (const raw of c.texts) {
    const text = normalise(raw);
    let n = textIndex.get(text);
    if (n === undefined) {
      n = textIndex.size + 1;
      textIndex.set(text, n);
      textUsers.push([]);
    }
    if (!c.refs.includes(n)) {
      c.refs.push(n);
      textUsers[n - 1].push(`${c.name} ${c.version}`);
    }
  }
}

const lines = [
  "Third-party notices for Talos Labs",
  "",
  "Generated by `node scripts/third-party-notices.mjs` from",
  `\`cargo metadata --format-version 1 --locked --filter-platform <${platforms.join(" and ")}> --manifest-path ${manifest}\``,
  `and \`pnpm ${pnpmArgs.join(" ")}\`.`,
  "",
  "Talos Labs includes the components below. Each keeps its own licence. The full texts follow the list.",
  "",
  "== Components ==",
  "",
];
for (const c of components) {
  const refs = c.refs.length === 0 ? "no licence file in the package" : `texts ${c.refs.join(", ")}${c.standard ? " (standard text, no file in the package)" : ""}`;
  lines.push(`${c.name} ${c.version} (${c.kind})`);
  lines.push(`  Licence: ${c.licence}; ${refs}`);
  if (c.url) lines.push(`  Source: ${c.url}`);
  if (c.note) lines.push(`  Note: ${c.note}`);
  lines.push("");
}
lines.push("== Licence texts ==", "");
for (const [text, n] of textIndex) {
  lines.push(`-------- Text ${n}, used by: ${textUsers[n - 1].join(", ")}`, "", text, "");
}
writeFileSync(output, lines.join("\n"));
process.stdout.write(`wrote ${output}: ${components.length} components, ${textIndex.size} distinct texts\n`);
