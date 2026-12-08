#!/usr/bin/env node
// BETA design guide check (guide 1.0, section 9). Same file in Team Portal, BETA One and the website.
//
//   node scripts/design-check.mjs                  check: fail on anything not in the baseline
//   node scripts/design-check.mjs --shrink         remove baseline entries that are now fixed (never adds)
//   node scripts/design-check.mjs --write-baseline write the baseline from today's code (first run only)
//   node scripts/design-check.mjs --list           print every violation (not just new ones)
//
// Rules (GUIDE.md section 9). Rule 7 (tap targets under 44px on a phone) is a browser test, not this file.
//   colour   hex / rgb() / rgba() / hsl() colour outside tokens.css
//   size     font-size that is not var(--text-*), var(--role-*), var(--mk-*), inherit or 0
//   radius   border-radius that is not var(--radius-*), 0, 50% or inherit
//   shadow   box-shadow that is not var(--shadow-*), var(--glow-*), var(--focus-ring*) or none
//   family   font-family that is not var(--font-display|body|mono) or inherit
//   media    @media / matchMedia width other than 639, 640, 1023, 1024
//   tokens   tokens.css differs from the guide copy (hash in design-guide.json)
//
// The baseline (design-baseline.json) lists today's violations as "file | rule | value": count.
// Line numbers are not in it, so editing a file does not make old violations look new.
// A count that goes UP, or a new entry, fails. Fix things, then run --shrink.

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'design-baseline.json');
const GUIDE = join(ROOT, 'design-guide.json');
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'tests', 'scripts', 'supabase', 'docs', 'public', 'out', 'coverage', 'pictures']);
const EXT = new Set(['.css', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.html']);
const ALLOWED_WIDTHS = new Set([639, 640, 1023, 1024]);

const args = new Set(process.argv.slice(2));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name) && !name.startsWith('.')) walk(p, out); }
    else if (EXT.has(extname(name)) && name !== 'tokens.css' && !name.endsWith('.d.ts') && !name.endsWith('.min.js')) out.push(p);
  }
  return out;
}

// Replace comments with spaces of the same length (and keep newlines) so line numbers stay right.
function blank(s) { return s.replace(/[^\n]/g, ' '); }
function stripComments(text, ext) {
  let t = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (ext === '.html') t = t.replace(/<!--[\s\S]*?-->/g, blank);
  if (ext !== '.css' && ext !== '.html') t = t.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, p) => p + blank(m.slice(p.length)));
  return t;
}

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
const norm = (v) => v.replace(/\s+/g, ' ').trim().replace(/#[0-9a-f]{3,8}\b/gi, (h) => h.toLowerCase()).slice(0, 110);

const TOKEN_OK = {
  size: /^(inherit|0|var\(--(text|role|mk)-[a-z0-9-]+(\s*,[^)]*)?\))$/i,
  radiusPart: /^(0|0px|50%|inherit|var\(--radius-[a-z0-9-]+(\s*,[^)]*)?\))$/i,
  shadow: /^(none|inherit|var\(--(shadow|glow|focus-ring)[a-z0-9-]*(\s*,[^)]*)?\))$/i,
  family: /^(inherit|var\(--font-(display|body|mono)(\s*,[^)]*)?\))$/i,
};
const COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-z_-])|\b(?:rgba?|hsla?)\(/gi;

// split on top-level commas / spaces (ignore those inside parentheses)
function split(v, sepChar) {
  const parts = []; let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth === 0 && (sepChar === ',' ? ch === ',' : /\s/.test(ch))) { if (cur.trim()) parts.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function camelToKebab(p) { return p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()); }

const found = []; // { file, line, rule, value }
function add(file, line, rule, value) { found.push({ file, line, rule, value: norm(value) }); }

function checkDeclaration(file, line, prop, rawValue) {
  const value = rawValue.replace(/!important/i, '').trim();
  if (!value) return;
  switch (prop) {
    case 'font-size':
      if (!TOKEN_OK.size.test(value)) add(file, line, 'size', value);
      break;
    case 'font': {
      // shorthand: [style] [weight] size[/line-height] family
      const parts = split(value, ' ');
      const sizeIdx = parts.findIndex((p) => /^(\d*\.?\d+(px|rem|em|%)|xx?-?(small|large)|small|medium|large|var\(--(text|role|mk)-[a-z0-9-]+[^)]*\)|clamp\(.*\))(\/\S+)?$/i.test(p));
      if (sizeIdx >= 0) {
        const sz = parts[sizeIdx].split('/')[0];
        if (!TOKEN_OK.size.test(sz)) add(file, line, 'size', sz);
        const fam = parts.slice(sizeIdx + 1).join(' ');
        if (fam) { const first = split(fam, ',')[0]; if (!TOKEN_OK.family.test(first)) add(file, line, 'family', fam); }
      }
      break;
    }
    case 'font-family': {
      const first = split(value, ',')[0] || '';
      if (!TOKEN_OK.family.test(first)) add(file, line, 'family', value);
      break;
    }
    case 'box-shadow':
      for (const one of split(value, ',')) if (!TOKEN_OK.shadow.test(one)) { add(file, line, 'shadow', value); break; }
      break;
    default:
      if (/^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/.test(prop) || prop === 'border-radius') {
        const bad = split(value.replace(/\//g, ' '), ' ').some((p) => !TOKEN_OK.radiusPart.test(p));
        if (bad) add(file, line, 'radius', value);
      }
  }
}

function scan(file, text, ext) {
  const t = stripComments(text, ext);

  // 1. CSS declarations (also inside <style>, template strings and style="" attributes)
  const DECL = ext === '.css'
    ? /(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]*)/gi
    : /(?:^|[;{\s"'`])([a-z-]+)\s*:\s*([^;{}"'`\n]*(?:\([^)]*\)[^;{}"'`\n]*)*)/gi;
  for (const m of t.matchAll(DECL)) {
    const prop = m[1].toLowerCase();
    if (/^(font-size|font|font-family|box-shadow|border-radius|border-[a-z]+-[a-z]+-radius|border-[a-z]+-radius)$/.test(prop)) checkDeclaration(file, lineOf(t, m.index), prop, m[2]);
  }
  // 1b. camelCase style objects (React / JS)
  if (ext !== '.css') {
    const CAMEL = /\b(fontSize|fontFamily|boxShadow|borderRadius|border(?:Top|Bottom)(?:Left|Right)Radius)\s*:\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`|(-?\d*\.?\d+))/g;
    for (const m of t.matchAll(CAMEL)) {
      let v = m[2] ?? m[3] ?? m[4];
      if (v === undefined) { v = m[5]; if (Number(v) !== 0) v = v + 'px'; else v = '0'; }
      checkDeclaration(file, lineOf(t, m.index), camelToKebab(m[1]), v);
    }
  }

  // 2. colours: in CSS only inside declaration values (so #id selectors are ignored); elsewhere inside string literals
  if (ext === '.css') {
    for (const m of t.matchAll(/(?:^|[;{\s])(?:--[a-z0-9-]+|[a-z-]+)\s*:\s*([^;{}]*)/gi)) {
      const val = m[1].replace(/url\([^)]*\)/gi, '');
      for (const c of val.matchAll(COLOUR)) add(file, lineOf(t, m.index), 'colour', c[0].endsWith('(') ? val.trim() : c[0]);
    }
  } else {
    for (const m of t.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
      const s = m[2].replace(/&#\d+;/g, '');
      if (/^(https?:|\/|\.\/)/.test(s) && !/\s/.test(s)) continue;
      for (const c of s.matchAll(COLOUR)) {
        add(file, lineOf(t, m.index), 'colour', c[0].endsWith('(') ? s : c[0]);
      }
    }
    // style="color:#fff" in html is caught above by DECL for size/radius etc; colours in attributes:
    if (ext === '.html') for (const m of t.matchAll(/style\s*=\s*"([^"]*)"/gi)) for (const c of m[1].matchAll(COLOUR)) add(file, lineOf(t, m.index), 'colour', c[0].endsWith('(') ? m[1] : c[0]);
  }

  // 3. media widths (CSS, matchMedia strings, html media attributes)
  for (const m of t.matchAll(/\(\s*(min|max)-width\s*:\s*(-?\d*\.?\d+)\s*(px|em|rem)?\s*\)/gi)) {
    const unit = (m[3] || 'px').toLowerCase();
    const px = unit === 'px' ? Number(m[2]) : Number(m[2]) * 16;
    if (!ALLOWED_WIDTHS.has(px)) add(file, lineOf(t, m.index), 'media', `${m[1]}-width: ${m[2]}${unit}`);
  }
  for (const m of t.matchAll(/\(\s*width\s*(<=|>=|<|>)\s*(\d*\.?\d+)\s*(px|em|rem)?\s*\)/gi)) {
    const unit = (m[3] || 'px').toLowerCase();
    const px = unit === 'px' ? Number(m[2]) : Number(m[2]) * 16;
    if (!ALLOWED_WIDTHS.has(px)) add(file, lineOf(t, m.index), 'media', `width ${m[1]} ${m[2]}${unit}`);
  }
}

// --- run ----------------------------------------------------------------
const files = walk(ROOT);
for (const f of files) {
  const rel = relative(ROOT, f).split(sep).join('/');
  scan(rel, readFileSync(f, 'utf8'), extname(f));
}

// rule 8: tokens.css is the guide's copy
const problems = [];
const tokenFiles = [];
(function findTokens(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(name) && !name.startsWith('.')) findTokens(p); }
    else if (name === 'tokens.css') tokenFiles.push(p);
  }
})(ROOT);
if (!existsSync(GUIDE)) problems.push('design-guide.json is missing (it records the guide version and the tokens.css hash).');
else if (!tokenFiles.length) problems.push('No tokens.css found. Copy it from the BETA design guide.');
else {
  const g = JSON.parse(readFileSync(GUIDE, 'utf8'));
  const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  for (const p of tokenFiles) if (hash(p) !== g.tokensSha256) problems.push(`${relative(ROOT, p).split(sep).join('/')} differs from the BETA design guide ${g.version} copy. Copy it again; never edit it.`);
}

// --- baseline ------------------------------------------------------------
const key = (v) => `${v.file} | ${v.rule} | ${v.value}`;
const counts = {};
for (const v of found) counts[key(v)] = (counts[key(v)] || 0) + 1;
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

if (args.has('--write-baseline')) {
  writeFileSync(BASELINE, JSON.stringify({ guide: '1.0', note: 'Today\'s design-guide violations. The check fails on anything not listed here. Fix things, then run: node scripts/design-check.mjs --shrink', entries: sorted(counts) }, null, 1) + '\n');
  console.log(`Baseline written: ${Object.keys(counts).length} entries, ${found.length} violations.`);
  process.exit(problems.length ? 1 : 0);
}

const base = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')).entries : null;
if (!base) { console.error('design-baseline.json is missing. Run: node scripts/design-check.mjs --write-baseline'); process.exit(1); }

if (args.has('--shrink')) {
  const next = {};
  for (const [k, n] of Object.entries(base)) { const now = counts[k] || 0; if (now > 0) next[k] = Math.min(n, now); }
  writeFileSync(BASELINE, JSON.stringify({ guide: '1.0', note: 'Today\'s design-guide violations. The check fails on anything not listed here. Fix things, then run: node scripts/design-check.mjs --shrink', entries: sorted(next) }, null, 1) + '\n');
  const before = Object.values(base).reduce((a, b) => a + b, 0), after = Object.values(next).reduce((a, b) => a + b, 0);
  console.log(`Baseline shrunk: ${before} -> ${after} violations.`);
  process.exit(0);
}

const byRule = {};
for (const v of found) byRule[v.rule] = (byRule[v.rule] || 0) + 1;
const total = found.length;
const baseTotal = Object.values(base).reduce((a, b) => a + b, 0);

const fresh = [];
const seen = {};
for (const v of found) {
  const k = key(v); seen[k] = (seen[k] || 0) + 1;
  if (seen[k] > (base[k] || 0)) fresh.push(v);
}
if (args.has('--list')) for (const v of found) console.log(`${v.file}:${v.line}  [${v.rule}]  ${v.value}`);

const fixed = Object.entries(base).reduce((a, [k, n]) => a + Math.max(0, n - (counts[k] || 0)), 0);
console.log(`Design check (guide 1.0): ${total} known violations (${Object.entries(byRule).map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}); baseline ${baseTotal}${fixed ? `; ${fixed} fixed since (run --shrink)` : ''}.`);

if (problems.length || fresh.length) {
  for (const p of problems) console.error(`FAIL  ${p}`);
  if (fresh.length) {
    console.error(`FAIL  ${fresh.length} new violation${fresh.length > 1 ? 's' : ''} of the BETA design guide (use a token from tokens.css, or ask Pixel to add one):`);
    for (const v of fresh.slice(0, 40)) console.error(`  ${v.file}:${v.line}  [${v.rule}]  ${v.value}`);
    if (fresh.length > 40) console.error(`  ... and ${fresh.length - 40} more`);
  }
  process.exit(1);
}
console.log('OK  nothing new.');
