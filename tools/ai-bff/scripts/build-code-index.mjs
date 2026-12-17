#!/usr/bin/env node
/**
 * Builds the local code index (flag `support-code-index`) from checked-out source trees.
 *
 *   node build-code-index.mjs --out DIR [--core DIR] [--go DIR] [--schema-forge DIR]
 *
 * Each source is a directory (a git work tree: only tracked files are considered; or a plain tree). The files
 * the rules of code-index-rules.mjs accept are copied to DIR/<repo>/<same path>, and DIR/.code-index.json
 * (what is inside: repos, commits, counts) and DIR/.code-index-manifest.txt (one `path<TAB>bytes` per file) are
 * written last: the BFF treats a directory without the manifest as "no index". Normally run through
 * build-code-index.sh, which also fetches git URLs.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { includeFile } from './code-index-rules.mjs';

export const MANIFEST = '.code-index-manifest.txt';
export const META = '.code-index.json';

function listFiles(root) {
  if (existsSync(join(root, '.git'))) {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], { maxBuffer: 1 << 28 }).toString('utf8');
    return out.split('\0').filter(Boolean);
  }
  const files = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.isFile()) files.push(rel);
    }
  };
  walk(root, '');
  return files;
}

function commitOf(root) {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

/** Copies the accepted files of one repository; returns its entries. */
export function indexRepo({ repo, root, out }) {
  const entries = [];
  for (const rel of listFiles(root)) {
    const abs = join(root, rel);
    let st;
    try { st = lstatSync(abs); } catch { continue; }
    if (!st.isFile() || st.isSymbolicLink()) continue; // never a link: it could point out of the tree
    if (!includeFile(repo, rel, st.size)) continue;
    const dest = join(out, repo, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(abs, dest);
    entries.push({ path: `${repo}/${rel}`, bytes: st.size });
  }
  return entries;
}

export function buildIndex({ out, sources }) {
  const target = resolve(out);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const repos = {};
  const all = [];
  for (const [repo, root] of Object.entries(sources)) {
    if (!root) continue;
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`source of ${repo} is not a directory: ${root}`);
    const entries = indexRepo({ repo, root: resolve(root), out: target });
    repos[repo] = { commit: commitOf(resolve(root)), files: entries.length, bytes: entries.reduce((n, e) => n + e.bytes, 0) };
    all.push(...entries);
  }
  all.sort((a, b) => (a.path < b.path ? -1 : 1));
  writeFileSync(join(target, MANIFEST), all.map(e => `${e.path}\t${e.bytes}`).join('\n') + (all.length ? '\n' : ''));
  const meta = { builtAt: new Date().toISOString(), files: all.length, bytes: all.reduce((n, e) => n + e.bytes, 0), repos };
  writeFileSync(join(target, META), JSON.stringify(meta, null, 2) + '\n');
  return meta;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  return args;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    console.error('usage: build-code-index.mjs --out DIR [--core DIR] [--go DIR] [--schema-forge DIR]');
    process.exit(2);
  }
  const meta = buildIndex({ out: args.out, sources: { etendo_core: args.core, 'com.etendoerp.go': args.go, schema_forge: args['schema-forge'] } });
  console.log(JSON.stringify(meta, null, 2));
}
