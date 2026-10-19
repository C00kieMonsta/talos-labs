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

const components = [];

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
        texts: dir ? licenceTexts(dir, null) : [],
      });
    });
  }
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

const date = new Date().toISOString().slice(0, 10);
const lines = [
  "Third-party notices for Talos Labs",
  "",
  `Generated on ${date} by \`node scripts/third-party-notices.mjs\` from`,
  `\`cargo metadata --format-version 1 --locked --filter-platform <${platforms.join(" and ")}> --manifest-path ${manifest}\``,
  `and \`pnpm ${pnpmArgs.join(" ")}\`.`,
  "",
  "Talos Labs includes the components below. Each keeps its own licence. The full texts follow the list.",
  "",
  "== Components ==",
  "",
];
for (const c of components) {
  const refs = c.refs.length > 0 ? `texts ${c.refs.join(", ")}` : "no licence file in the package";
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
