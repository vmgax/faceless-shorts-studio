// Shared by gen-registry.mjs, frames.mjs and render-all.mjs.
//
// Shots are found by READING each file's text for its compositionConfig, never by importing it,
// so a half-written shot elsewhere in src/shots can't break the scan.
//
// oneShotEntry() writes a bundle entry that imports ONLY the shots asked for. frames.mjs and
// render-all.mjs use it whenever they're given shot ids, so several shorts can be built at once
// in one checkout: a broken file in another worker's short is never bundled into yours.
import { readdirSync, readFileSync, writeFileSync, renameSync, mkdirSync, statSync, existsSync, rmSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const srcDir = path.join(root, 'src');
export const shotsDir = path.join(srcDir, 'shots');
const entryDir = path.join(srcDir, '.entry'); // gitignored

// bundle() copies all of media/ into a new temp folder on every run and never deletes it, which
// filled the disk on 2026-12-22. Delete this run's own bundle when the process exits, on success or
// error. Only ever the folder passed in, and only if it has the bundler's own temp-folder name.
export function removeBundleOnExit(dir) {
  if (!path.basename(dir).startsWith('remotion-webpack-bundle-')) return;
  process.on('exit', () => {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover is only wasted disk */ }
  });
}

export function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

export function parseConfig(src) {
  const block = /export\s+const\s+compositionConfig\s*=\s*{([\s\S]*?)}\s*;/.exec(src);
  if (!block) return null;
  const body = block[1];
  const str = (k) => { const m = new RegExp(k + "\\s*:\\s*['\"]([^'\"]+)['\"]").exec(body); return m ? m[1] : undefined; };
  const num = (k) => { const m = new RegExp(k + "\\s*:\\s*([0-9.]+)").exec(body); return m ? Number(m[1]) : undefined; };
  const bool = (k) => new RegExp(k + "\\s*:\\s*true").test(body);
  const id = str('id');
  if (!id) return null;
  return {
    id,
    durationInSeconds: num('durationInSeconds') ?? 5,
    fps: num('fps') ?? 30,
    width: num('width') ?? 1920,
    height: num('height') ?? 1080,
    transparent: bool('transparent'),
  };
}

// Import path of a shot file as seen from src/ (no extension), e.g. './shots/short-16/Short16Roc'.
export function importPath(file) {
  return './' + path.relative(srcDir, file).replace(/\\/g, '/').replace(/\.tsx$/, '');
}

// Every shot with a parseable compositionConfig, sorted by file path. Duplicate ids keep the first.
export function scanShots({ filter = () => true, warn = console.warn } = {}) {
  let files = [];
  try { files = walk(shotsDir); } catch { files = []; }
  const shots = [];
  const seen = new Set();
  for (const file of files.sort()) {
    const group = path.relative(shotsDir, file).split(path.sep)[0];
    if (!filter(group)) continue;
    const cfg = parseConfig(readFileSync(file, 'utf8'));
    if (!cfg) { warn('  skip (no compositionConfig):', path.relative(root, file)); continue; }
    if (seen.has(cfg.id)) { warn('  DUPLICATE id, skipping:', cfg.id, path.relative(root, file)); continue; }
    seen.add(cfg.id);
    shots.push({ ...cfg, file, imp: importPath(file) });
  }
  return shots;
}

// The shots with these ids, in the order given. Throws if an id is missing or used twice.
export function findShots(ids) {
  const byId = new Map();
  let files = [];
  try { files = walk(shotsDir); } catch { files = []; }
  for (const file of files.sort()) {
    const cfg = parseConfig(readFileSync(file, 'utf8'));
    if (!cfg || !ids.includes(cfg.id)) continue;
    if (byId.has(cfg.id)) {
      throw new Error(`shot id ${cfg.id} is used by two files: ${path.relative(root, byId.get(cfg.id).file)} and ${path.relative(root, file)}`);
    }
    byId.set(cfg.id, { ...cfg, file, imp: importPath(file) });
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    throw new Error(`no shot file under src/shots declares compositionConfig id ${missing.join(', ')}`);
  }
  return ids.map((id) => byId.get(id));
}

// Write a file only if its content changed (keeps webpack's cache valid), via a temp file and a
// rename, so another process never reads it half-written.
export function writeIfChanged(file, content) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

// A bundle entry that registers only these shots. The file name is stable per set of ids, so
// repeat runs reuse webpack's cache, and two workers on different shots never share a file.
export function oneShotEntry(shots) {
  mkdirSync(entryDir, { recursive: true });
  const name = shots.map((s) => s.id).join('+');
  const file = path.join(entryDir, `${name}.tsx`);
  let src = '// AUTO-GENERATED by scripts/shots-lib.mjs: bundle entry for only these shots. Do not edit.\n';
  src += "import type React from 'react';\n";
  src += "import { registerRoot } from 'remotion';\n";
  src += "import { Compositions } from '../Compositions';\n";
  shots.forEach((s, i) => {
    src += `import Shot${i}, { compositionConfig as cfg${i} } from '.${s.imp}';\n`;
  });
  src += '\nconst shots: { Comp: React.FC; config: any }[] = [\n';
  shots.forEach((_, i) => { src += `  { Comp: Shot${i} as React.FC, config: cfg${i} },\n`; });
  src += '];\n\nregisterRoot(() => <Compositions shots={shots} />);\n';
  writeIfChanged(file, src);
  return file;
}
