#!/usr/bin/env node
// Checks that every version field agrees with apps/desktop/package.json, and with the tag on a tag build.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

const desktop = JSON.parse(read("apps/desktop/package.json")).version;
const rootPkg = JSON.parse(read("package.json")).version;

// The first version key of the [package] table.
const cargoToml = read("apps/desktop/src-tauri/Cargo.toml");
const packageTable = cargoToml.split(/^\[(?!package\])/m)[0];
const cargoMatch = /^version\s*=\s*"([^"]+)"/m.exec(packageTable);
const cargo = cargoMatch ? cargoMatch[1] : null;

const tauriConf = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")).version;

const problems = [];
if (typeof desktop !== "string" || desktop.length === 0) problems.push("apps/desktop/package.json has no version");
if (rootPkg !== desktop) problems.push(`package.json says ${rootPkg}, apps/desktop/package.json says ${desktop}`);
if (cargo !== desktop) problems.push(`apps/desktop/src-tauri/Cargo.toml says ${cargo}, apps/desktop/package.json says ${desktop}`);
if (tauriConf !== "../package.json" && tauriConf !== desktop) {
  problems.push(`tauri.conf.json version is ${JSON.stringify(tauriConf)}; expected "../package.json" or "${desktop}"`);
}

// GITHUB_REF is refs/tags/v1.2.3 on a tag build.
const ref = process.env.GITHUB_REF ?? "";
if (ref.startsWith("refs/tags/")) {
  const tag = ref.slice("refs/tags/".length);
  if (tag !== `v${desktop}`) problems.push(`tag ${tag} does not match v${desktop}`);
}

if (problems.length > 0) {
  for (const p of problems) console.error(`version mismatch: ${p}`);
  process.exit(1);
}
console.log(`versions agree: ${desktop} (tauri.conf.json: ${tauriConf})`);
