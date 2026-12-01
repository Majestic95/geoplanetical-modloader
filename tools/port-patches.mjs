// Port helper: carries a mod's patches from one game build to the next. For each edit, the old `find` text becomes a
// pattern in which short identifiers are wildcards (a repeated name must match the same new name; keywords, property
// names after a dot and string text stay fixed), searched near the edit's anchor in the new bundle; the single match is
// the new `find` and gives the old -> new names it contains. Names the `replace` text uses that the `find` does not
// contain are looked up by their top-level definition (as tools/rename-map.py does); names the replace text declares
// itself (let/const, parameters) and the mod's own names (those starting with an --own prefix, e.g. the prefix of the
// globals the mod defines) stay, and so do the names the mod's own helper functions (`function <own prefix>...`) bind
// inside themselves (read with a JavaScript parser). Writes the ported patch files to <out dir> and a report; nothing in
// the mod is changed. The report gives each edit one verdict: ok; CHECK (ported, but something needs a look before it
// can be trusted, with the reason: a name it could not trace to the new build, a rename onto a name the replace
// declares, a name the replace declares that the game code around it also uses or now uses, a replace that starts
// with `name:`, a helper it could not read); FAIL (not placed: port it by hand). A text the tool cannot read exactly
// is never rewritten.
// Run from your mod workspace: bundles are read from .modding/decompiled/app-<build>/renderer/.
// With [tests dir], also rewrites the minified names inside string literals and template text of the test files
// (search strings they slice the bundle by, stub names they pass to new Function, names in their error text) into
// <out dir>/tests. Regression test: node tools/test-port-patches.mjs.
// Known limit: names a test compares as data (a call log, `c[0] === 'QxB'`) are renamed where they look like call
// arguments, while stub keys written as code are not; check such tests by hand after a port. A quoted one-letter
// name passed to a call ('X') is kept, as a fixture key would be. The reader is not a full JavaScript parser: a regular
// expression inside a template's `${...}`, a helper's parameter default that reads a name its body declares with var,
// a name the new build binds far from the edit, and a shorthand in a block after `case X:` or a label (`L:{0,A}`)
// can still be ported wrongly without a CHECK. The tool checks names,
// not behaviour: build the mod and run its tests after every port.
// Usage: node --max-old-space-size=8000 <loader>/tools/port-patches.mjs [--own <prefix> ...] <old build> <new build>
//          <mod dir> <out dir> [tests dir]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parse } from 'acorn';
import { DECOMPILED } from '../patcher/build.mjs';

const args = process.argv.slice(2);
const ownPrefixes = [];
for (let i = args.indexOf('--own'); i >= 0; i = args.indexOf('--own')) ownPrefixes.push(args.splice(i, 2)[1]);
const [oldB, newB, modDir, outDir, testsDir] = args;
if (!outDir || ownPrefixes.some(p => !p || p.startsWith('--'))) {
  console.error('usage: port-patches.mjs [--own <prefix> ...] <old build> <new build> <mod dir> <out dir> [tests dir]');
  process.exit(2);
}
// The folder holding app-<build>/: PORT_DECOMPILED (tools/test-port-patches.mjs uses fixtures), else the workspace's
// (patcher/build.mjs DECOMPILED: GEO_DECOMPILED, else .modding/decompiled in the workspace).
const decompiled = process.env.PORT_DECOMPILED || DECOMPILED;
const bundle = (b, file) => readFileSync(join(decompiled, `app-${b}`, 'renderer', file), 'utf8');
const KEYWORDS = new Set(('function return let const var if else for while do new this typeof instanceof in of try catch ' +
  'finally throw switch case default break continue async await class extends super null true false void delete yield ' +
  'static get set Math Number String Object Array JSON Map Set Error Infinity NaN undefined isFinite').split(' '));
const isName = t => /^[A-Za-z_$][\w$]*$/.test(t) && !KEYWORDS.has(t);
const own = t => ownPrefixes.some(p => t.startsWith(p));
// The names of the JavaScript environment (console, globalThis, ...; and the page's and workers' own): not game names,
// unless the game's bundle defines one of them itself.
const GLOBALS = new Set([...Object.getOwnPropertyNames(globalThis), ...('self window document navigator location ' +
  'postMessage importScripts addEventListener removeEventListener requestAnimationFrame cancelAnimationFrame ' +
  'localStorage sessionStorage indexedDB').split(' ')]);
// A / starts a regular expression at the start, after an operator or opening bracket, or after one of these words;
// after a name, a number, a string, a closing bracket or a postfix ++/-- it divides, except after the ) of
// if/while/for/with (a statement can start with a regular expression there).
const REGEX_AFTER = new Set('return typeof case do else in of new delete void throw instanceof yield await'.split(' '));
const skipBack = (out, p) => { while (p >= 0 && (out[p].kind === 'comment' || /^\s+$/.test(out[p].t))) p--; return p; };
function regexStart(out) {
  const p = skipBack(out, out.length - 1);
  if (p < 0) return true;
  const t = out[p];
  if (t.kind === 'str' || t.kind === 'regex') return false;
  if (/^[\w$]/.test(t.t)) return REGEX_AFTER.has(t.t);
  if ((t.t === '+' || t.t === '-') && out[p - 1]?.t === t.t) { // ++ or --: postfix after a value, so a division follows
    const q = skipBack(out, p - 2);
    return !(q >= 0 && (/^[\w$]/.test(out[q].t) || /^[)\]]$/.test(out[q].t)) && !REGEX_AFTER.has(out[q].t));
  }
  if (t.t === ')') { // the ) of if(...), while(...), for(...), with(...): a statement follows
    let depth = 0, m = p;
    for (; m >= 0; m--) { if (out[m].t === ')') depth++; else if (out[m].t === '(' && !--depth) break; }
    const q = skipBack(out, m - 1);
    return q >= 0 && /^(?:if|while|for|with)$/.test(out[q].t) && out[q - 1]?.t !== '.'; // (not a .with(...) member)
  }
  return !/^[\]}`]$/.test(t.t);
}

// Tokens: strings (with ${...} parts of template literals tokenised again), regular expressions, names, numbers, other
// characters.
function tokens(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) { // comments stay as they are
      const end = src[i + 1] === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i) + 2;
      const j = end <= i ? src.length : end;
      out.push({ t: src.slice(i, j), kind: 'comment' }); i = j;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      // (a quote with no closing quote on its line: the text was misread; exact() then refuses it)
      out.push({ t: src.slice(i, j + 1), kind: 'str', open: src[j] !== c }); i = j + 1;
    } else if (c === '`') {
      out.push({ t: '`', kind: 'punct' }); let j = i + 1, lit = '';
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { lit += src.slice(j, j + 2); j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') {
          if (lit) out.push({ t: lit, kind: 'str', tpl: true }); lit = '';
          let depth = 1, k = j + 2;
          while (k < src.length && depth) {
            const ch = src[k];
            if (ch === '"' || ch === "'" || ch === '`') { // skip a nested string, so its braces do not count
              let m = k + 1;
              while (m < src.length && src[m] !== ch) m += src[m] === '\\' ? 2 : 1;
              k = m + 1; continue;
            }
            if (ch === '{') depth++; else if (ch === '}') depth--;
            k++;
          }
          out.push({ t: '${', kind: 'punct' }, ...tokens(src.slice(j + 2, k - 1)), { t: '}', kind: 'punct' }); j = k; continue;
        }
        lit += src[j++];
      }
      if (lit) out.push({ t: lit, kind: 'str', tpl: true });
      out.push({ t: '`', kind: 'punct', open: j >= src.length }); i = j + 1;
    } else if (c === '/' && regexStart(out)) { // a regular expression: one token, so its quotes start no string
      let j = i + 1, cls = false;
      while (j < src.length && src[j] !== '\n' && (cls || src[j] !== '/')) {
        if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false;
        j++;
      }
      if (j >= src.length || src[j] === '\n') { out.push({ t: '/', kind: 'punct' }); i++; continue; }
      j++;
      while (j < src.length && /[a-z]/.test(src[j])) j++;
      out.push({ t: src.slice(i, j), kind: 'regex' }); i = j;
    } else {
      const m = /^(?:[A-Za-z_$][\w$]*|\d+(?:\.\d+)?(?:e-?\d+)?|\s+|[\s\S])/.exec(src.slice(i, i + 200));
      const t = m[0]; out.push({ t, kind: isName(t) ? 'name' : 'punct' }); i += t.length;
    }
  }
  // A name right after a dot (property access), or an object-literal key ({k: or ,k:), stays fixed. The third dot of a
  // spread (`...o`) is not a property access.
  for (let k = 0; k < out.length; k++) {
    if (out[k].kind !== 'name') continue;
    let p = k - 1, n = k + 1;
    while (p >= 0 && /^\s+$/.test(out[p].t)) p--;
    while (n < out.length && /^\s+$/.test(out[n].t)) n++;
    // (a member's key may follow get, set, static or async: `{get A(){`)
    const pk = p >= 0 && /^(?:get|set|static|async)$/.test(out[p].t) ? skipBack(out, p - 1) : p;
    const member = pk < 0 || out[pk].t === '{' || out[pk].t === ',' || out[pk].t === ';' && pk !== p;
    if (p >= 0 && out[p].t === '.' && out[p - 1]?.t !== '.') out[k].kind = 'prop';
    // (a label after break/continue on the same line, like its definition below; after a line break, a new statement)
    else if (p >= 0 && /^(?:break|continue)$/.test(out[p].t) && !out.slice(p + 1, k).some(tk => /[\r\n]/.test(tk.t))) out[k].kind = 'prop';
    else if ((p < 0 || /^[{,;})]$/.test(out[p].t)) && n < out.length && out[n].t === ':' && out[n + 1]?.t !== ':') out[k].kind = 'prop';
    else if (member && out[n]?.t === '(') { // a method in an object literal: `,apply(A,B){`
      let depth = 0, m = n;
      for (; m < out.length; m++) { if (out[m].t === '(') depth++; else if (out[m].t === ')' && !--depth) break; }
      do m++; while (m < out.length && /^\s+$/.test(out[m].t));
      if (out[m]?.t === '{') out[k].kind = 'prop';
    }
  }
  return out;
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Pattern for a find text: each distinct short name becomes a capture group; repeats use a backreference.
function findPattern(find, { backrefs = true } = {}) {
  const groups = new Map(); let rx = '';
  for (const tk of tokens(find)) {
    if (tk.kind === 'name' && tk.t.length <= 4 && !own(tk.t)) {
      if (groups.has(tk.t)) rx += backrefs ? `\\k<g${groups.get(tk.t)}>` : '(?<![\\w$])[A-Za-z_$][\\w$]{0,4}(?![\\w$])';
      else { groups.set(tk.t, groups.size); rx += `(?<![\\w$])(?<g${groups.size - 1}>[A-Za-z_$][\\w$]{0,4})(?![\\w$])`; }
    } else rx += esc(tk.t);
  }
  return { rx, names: [...groups.keys()] };
}
// Names a replace text declares itself (so they are not game references): let/const/var X, (a,b)=>, X=>, function f(a).
function declared(text) {
  const d = new Set();
  for (const m of text.matchAll(/\b(?:let|const|var)\s+([^;]+)/g)) for (const part of m[1].split(',')) { const n = /^\s*([A-Za-z_$][\w$]*)\s*=/.exec(part); if (n) d.add(n[1]); }
  for (const m of text.matchAll(/\(([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*)\)\s*=>/g)) for (const n of m[1].split(',')) d.add(n.trim());
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=>/g)) d.add(m[1]);
  for (const m of text.matchAll(/function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/g)) for (const n of m[1].split(',')) if (n.trim()) d.add(n.trim().split('=')[0].trim());
  for (const m of text.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) d.add(m[1]);
  return d;
}
// Top-level name lookup by definition (rename-map.py's method, in JS).
const defCache = new Map();
function topLevel(O, N, name) {
  const key = `${O.length}:${name}`;
  if (defCache.has(key)) return defCache.get(key);
  let res = null;
  for (const p of [`function ${esc(name)}\\(`, `(?<![\\w$.])${esc(name)}=(?!=)`, `class ${esc(name)}\\b`]) {
    const hits = [...O.matchAll(new RegExp(p, 'g'))];
    if (hits.length !== 1) continue;
    const at = hits[0].index;
    for (const len of [60, 120, 240, 480, 960]) {
      // No backreferences here: minified code reuses a name in nested scopes, which a new build may name apart.
      // The slice is cut back to the last complete token: a cut name (`retu` of `return`) would not match.
      const raw = O.slice(at, at + name.length + 40 + len), cut = raw.replace(/[A-Za-z_$][\w$]*$|\d+(?:\.\d*)?$/, '');
      const { rx } = findPattern(cut, { backrefs: false });
      const found = [...N.matchAll(new RegExp(rx, 'g'))];
      if (process.env.PORT_DEBUG) console.error(`  ${name} len ${len}: ${found.length} matches`);
      if (found.length === 1) {
        const head = new RegExp(p.replace(esc(name), '([A-Za-z_$][\\w$]*)')).exec(N.slice(found[0].index, found[0].index + name.length + 30));
        res = head ? head[1] : null; break;
      }
      if (!found.length) break;
    }
    break;
  }
  defCache.set(key, res);
  return res;
}
// Whether the tool reads a text exactly: its tokens join back to it. A text it misreads is never rewritten.
const exact = s => { const toks = tokens(s); return !toks.some(tk => tk.open) && toks.map(tk => tk.t).join('') === s; };
// Tokens with their offsets in the text.
const placed = text => { let at = 0; return tokens(text).map(tk => { const t = { ...tk, at }; at += tk.t.length; return t; }); };

// The mod's own helper functions in a replace text (`function <own prefix>...(...) {...}`): their extent, and the
// offsets of the names bound inside them (parameters, let/const/var, functions, classes, catch, destructuring), read
// with a JavaScript parser. Those names belong to the helper, not to the game: they are neither renamed nor looked up.
// Names a helper uses without binding them (game functions, or locals of a game function it sits in) are ported as usual.
function ownScopes(text) {
  const toks = placed(text), scopes = [];
  for (let k = 0; k < toks.length; k++) {
    if (toks[k].t !== 'function') continue;
    let m = k + 1;
    while (m < toks.length && /^\s+$|^\*$/.test(toks[m].t)) m++; // (function* too)
    if (!toks[m] || toks[m].kind !== 'name' || !own(toks[m].t)) continue;
    let depth = 0, n = m + 1, open = -1;
    for (; n < toks.length; n++) { // the body: the first { after the parameter list
      const t = toks[n].t;
      if (t === '(') depth++; else if (t === ')') depth--; else if (!depth && t === '{') { open = n; break; }
    }
    if (open < 0) continue;
    depth = 0;
    for (n = open; n < toks.length; n++) { const t = toks[n].t; if (t === '{' || t === '${') depth++; else if (t === '}' && !--depth) break; }
    if (n >= toks.length) continue;
    const start = toks[k].at, end = toks[n].at + 1, bound = ownBound(text.slice(start, end));
    scopes.push({ name: toks[m].t, start, end, offsets: bound?.offsets ?? null, names: bound?.names ?? new Set() });
    k = n;
  }
  return scopes;
}
// Scope analysis of one helper's source: every identifier that resolves to a binding inside it (offsets in `src`), and
// the names bound. Null when the source does not parse.
function ownBound(src) {
  let ast;
  try { ast = parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true }); } catch { return null; }
  const FN = /Function/, BLOCK = /^(?:BlockStatement|ForStatement|ForInStatement|ForOfStatement|SwitchStatement|StaticBlock|Program)$/;
  const decl = new Map(), refs = [], names = new Set();
  const add = (scope, n) => { (decl.get(scope) ?? decl.set(scope, new Set()).get(scope)).add(n); names.add(n); };
  const pattern = (p, scope) => {
    if (!p) return;
    if (p.type === 'Identifier') add(scope, p.name);
    else if (p.type === 'ObjectPattern') for (const q of p.properties) pattern(q.type === 'RestElement' ? q.argument : q.value, scope);
    else if (p.type === 'ArrayPattern') for (const q of p.elements) pattern(q, scope);
    else if (p.type === 'AssignmentPattern') pattern(p.left, scope);
    else if (p.type === 'RestElement') pattern(p.argument, scope);
  };
  const nearest = (anc, test) => { for (let i = anc.length - 1; i >= 0; i--) if (test(anc[i])) return anc[i]; return anc[0]; };
  const walk = (node, anc, parent, key) => {
    if (!node || typeof node.type !== 'string') return;
    if (FN.test(node.type)) {
      if (node.type === 'FunctionDeclaration' && node.id) add(nearest(anc, a => BLOCK.test(a.type) || FN.test(a.type)), node.id.name);
      else if (node.id) add(node, node.id.name);
      for (const p of node.params) pattern(p, node);
    } else if (node.type === 'VariableDeclaration') {
      const scope = node.kind === 'var' ? nearest(anc, a => FN.test(a.type)) : nearest(anc, a => BLOCK.test(a.type) || FN.test(a.type));
      for (const d of node.declarations) pattern(d.id, scope);
    } else if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && node.id) {
      add(node.type === 'ClassDeclaration' ? nearest(anc, a => BLOCK.test(a.type) || FN.test(a.type)) : node, node.id.name);
    } else if (node.type === 'CatchClause') pattern(node.param, node);
    else if (node.type === 'Identifier') {
      const notRef = (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
        (/^(?:Property|MethodDefinition|PropertyDefinition)$/.test(parent?.type) && key === 'key' && !parent.computed && !parent.shorthand) ||
        (/^(?:LabeledStatement|BreakStatement|ContinueStatement)$/.test(parent?.type) && key === 'label');
      if (!notRef) refs.push({ node, anc });
    }
    const next = [...anc, node];
    for (const [k, v] of Object.entries(node)) {
      if (Array.isArray(v)) for (const c of v) walk(c, next, node, k);
      else if (v && typeof v.type === 'string') walk(v, next, node, k);
    }
  };
  walk(ast, [], null, null);
  const offsets = new Set();
  for (const { node, anc } of refs) if ([...anc, node].some(s => decl.get(s)?.has(node.name))) offsets.add(node.start);
  return { offsets, names };
}
// Whether the name token at offset `at` is bound inside one of the mod's helpers.
const helperBound = (scopes, at) => scopes.some(s => at >= s.start && at < s.end && s.offsets?.has(at - s.start));
// Whether the name token k is a shorthand property of an object literal or pattern (`{A,B}`): renaming it must keep its
// key (`{A:e,B:t}`). The innermost open bracket is a { that starts an expression or a pattern, not a block.
function shorthand(toks, k) {
  const p = skipBack(toks, k - 1);
  let n = k + 1;
  while (n < toks.length && /^\s+$/.test(toks[n].t)) n++;
  const dflt = toks[n]?.t === '=' && !/^[=>]$/.test(toks[n + 1]?.t ?? ''); // `{A=1}`: a pattern's shorthand with a default
  if (p < 0 || !/^[{,]$/.test(toks[p].t) || !(/^[,}]$/.test(toks[n]?.t ?? '') || dflt)) return false;
  let depth = 0, m = k - 1;
  for (; m >= 0; m--) {
    const t = toks[m].t;
    if (t === ')' || t === ']' || t === '}') depth++;
    else if (t === '(' || t === '[' || t === '{' || t === '${') { if (!depth) break; depth--; }
  }
  if (m < 0 || toks[m].t !== '{') return false;
  const q = skipBack(toks, m - 1);
  if (q < 0) return false;
  const b = toks[q].t;
  if (b === '>' && toks[q - 1]?.t === '=') return false; // `=>{`: a function body
  return /^(?:[([,=:?{]|return|let|const|var)$/.test(b);
}
const rename = (text, map, keep, scopes = []) => { const toks = placed(text); return toks.map((tk, k) => {
  if (tk.kind !== 'name' || own(tk.t) || keep.has(tk.t) || helperBound(scopes, tk.at) || !map.has(tk.t) || map.get(tk.t) === tk.t) return tk.t;
  return shorthand(toks, k) ? `${tk.t}:${map.get(tk.t)}` : map.get(tk.t);
}).join(''); };

if (modDir === '--lookup') { // debug: node tools/port-patches.mjs <old> <new> --lookup NAME...
  const O = bundle(oldB, 'simulation-worker.bundle.js'), N = bundle(newB, 'simulation-worker.bundle.js');
  for (const name of args.slice(3)) console.log(name, '->', topLevel(O, N, name));
  process.exit(0);
}
const mod = JSON.parse(readFileSync(join(modDir, 'mod.json'), 'utf8'));
const report = [], globalMap = {}, tally = { ok: 0, CHECK: 0, FAIL: 0 }, oldWords = new Map();
const cache = {};
// A format-2 mod may have no patches. Its page scripts are not ported: they read the game's page, not its minified
// code (check them by hand on the new build).
for (const file of mod.patches || []) {
  const patch = JSON.parse(readFileSync(join(modDir, file), 'utf8'));
  const O = (cache[`o${patch.bundle}`] ||= bundle(oldB, patch.bundle)), N = (cache[`n${patch.bundle}`] ||= bundle(newB, patch.bundle));
  const edits = [], notes = [];
  for (const [i, e] of patch.edits.entries()) {
    // One verdict per edit: FAIL (not ported, or ported but not placed safely), CHECK (ported, but something needs a
    // look by hand before it can be trusted), ok.
    const fail = [], check = [];
    const verdict = (ported, changed = []) => {
      edits.push(ported);
      const st = fail.length ? 'FAIL' : check.length ? 'CHECK' : 'ok';
      tally[st]++;
      const reasons = [...fail, ...check].map(r => `\n    - ${r}`).join('');
      notes.push(`edit ${i + 1}: ${st}${changed.length ? ` (${changed.join(' ')})` : st === 'ok' ? ' (no renames)' : ''}${reasons}`);
    };
    if (!exact(e.find) || !exact(e.replace)) { fail.push('the tool cannot read this text exactly (port this edit by hand)'); verdict(e); continue; }
    const near = e.near ?? 2000, aNew = N.indexOf(e.anchor);
    if (aNew < 0 || N.indexOf(e.anchor, aNew + 1) >= 0) { fail.push(`anchor ${aNew < 0 ? 'not found' : 'not unique'} in the new build`); verdict(e); continue; }
    const { rx, names } = findPattern(e.find);
    const lo = Math.max(0, aNew - near - 500), window = N.slice(lo, aNew + near + 500 + e.find.length);
    const hits = [...window.matchAll(new RegExp(rx, 'g'))];
    if (hits.length !== 1) { fail.push(`find pattern matches ${hits.length} times near the anchor`); verdict(e); continue; }
    const local = new Map(names.map((n, k) => [n, hits[0].groups[`g${k}`]]));
    // The mod's own helper functions inside the replace: the names they bind stay theirs.
    const scopes = ownScopes(e.replace);
    for (const s of scopes) if (!s.offsets) check.push(`helper ${s.name} could not be read; its names were ported as if they were the game's`);
    const outside = scopes.reduce((t, s) => t.slice(0, s.start) + ' '.repeat(s.end - s.start) + t.slice(s.end), e.replace);
    // Names the replace declares itself (outside its helpers) stay, unless the find contains them: a replace that
    // re-declares a game function (`function To(`) must carry its new name, or every caller would call an undefined name.
    const keep = new Set([...declared(outside)].filter(n => !names.includes(n)));
    // The replace's names that may be the game's: not the mod's own, not bound in a helper, not declared by the replace.
    const free = placed(e.replace).filter(tk => tk.kind === 'name' && !own(tk.t) && !helperBound(scopes, tk.at) && !keep.has(tk.t));
    // Locals of the surrounding code that the replace uses but the find does not contain: match a wider context of
    // the old find (shrinking until it matches once around the new find) and take its names too.
    const oAt = O.indexOf(e.find), nAt = lo + hits[0].index;
    const needed = free.filter(tk => !local.has(tk.t) && tk.t.length <= 2).map(tk => tk.t);
    // (The names the replace declares are matched too: a game local of the surrounding code with the same name, now
    // renamed, means some uses of that name in the replace may mean the game's.)
    const declaredShort = [...keep].filter(n => n.length <= 2);
    let matched = false;
    if ((needed.length || declaredShort.length) && oAt >= 0) {
      for (const pad of [1200, 600, 300, 150, 80]) {
        const ctx = findPattern(O.slice(Math.max(0, oAt - pad), oAt + e.find.length + pad));
        const win = N.slice(Math.max(0, nAt - pad - 400), nAt + e.find.length + pad + 400);
        const m = [...win.matchAll(new RegExp(ctx.rx, 'g'))];
        if (m.length !== 1) continue;
        const wide = new Map(ctx.names.map((n, k) => [n, m[0].groups[`g${k}`]]));
        for (const n of needed) if (wide.has(n)) local.set(n, wide.get(n));
        for (const n of declaredShort) if (wide.has(n) && wide.get(n) !== n) check.push(`the replacement declares ${n}, and the surrounding game code's ${n} is now ${wide.get(n)}: check which one each use of ${n} means`);
        if (needed.length) notes.push(`edit ${i + 1}: context of ${pad} chars matched for ${[...new Set(needed.filter(n => wide.has(n)))].join(',') || 'none'}`);
        matched = true;
        break;
      }
    }
    // The find is not in the old bundle as written: the code around it cannot be compared at all.
    if (oAt < 0 && keep.size) check.push(`the find is not in the old build as written, so the names the replacement declares (${[...keep].join(', ')}) could not be compared with the game code around it`);
    // Without that match the tool cannot tell: a declared name the old surrounding code also uses is reported.
    if (!matched && declaredShort.length) {
      const around = oAt >= 0 ? O.slice(Math.max(0, oAt - 1200), oAt + e.find.length + 1200) : '';
      for (const n of declaredShort) if (new RegExp(`(?<![\\w$.])${esc(n)}(?![\\w$])`).test(around)) check.push(`the replacement declares ${n}, which the surrounding game code also uses, and that code could not be matched in the new build: check which one each use of ${n} means`);
    }
    // The replace's text starts with `name:` while the find does not: an object key, or the tail of a ternary? Only a
    // person can tell.
    const head = /^\s*([A-Za-z_$][\w$]*)\s*:(?!:)/.exec(e.replace);
    if (head && !own(head[1]) && !new RegExp(`^\\s*${esc(head[1])}\\s*:`).test(e.find)) check.push(`the replacement starts with ${head[1]}: (read as an object key, kept as is)`);
    // Names in the replace that the find does not give: game references, looked up by definition. One that cannot be
    // found stays as it is, which is right only if the new build still means the same thing by it: CHECK.
    // A name the old bundle never uses (other than as a property) is the mod's own, added by this replace: it stays,
    // unless the new build now uses that name near the edit.
    const nearNew = N.slice(Math.max(0, nAt - near - 2000), nAt + e.find.length + near + 2000);
    const nearOld = oAt >= 0 ? O.slice(Math.max(0, oAt - near - 2000), oAt + e.find.length + near + 2000) : null;
    const word = n => new RegExp(`(?<![\\w$.])${esc(n)}(?![\\w$])`);
    const inOld = n => oldWords.get(`${patch.bundle}:${n}`) ?? oldWords.set(`${patch.bundle}:${n}`, word(n).test(O)).get(`${patch.bundle}:${n}`);
    // (a one-letter name defined exactly once in the whole bundle, `var X=` or `function X(`, is a top-level one)
    const definedOnceInOld = n => (O.match(new RegExp(`(?<![\\w$.])${esc(n)}=(?!=)|function ${esc(n)}\\(`, 'g')) || []).length === 1;
    const definedInOld = n => new RegExp(`(?<![\\w$.])${esc(n)}=(?!=)|function ${esc(n)}\\(|class ${esc(n)}\\b`).test(O);
    for (const tk of free) {
      if (local.has(tk.t) || check.some(r => r.includes(`'${tk.t}'`))) continue;
      if (GLOBALS.has(tk.t) && !(oldWords.get(`${patch.bundle}:def:${tk.t}`) ?? oldWords.set(`${patch.bundle}:def:${tk.t}`, definedInOld(tk.t)).get(`${patch.bundle}:def:${tk.t}`))) continue;
      if (!inOld(tk.t)) {
        if (word(tk.t).test(nearNew)) check.push(`name '${tk.t}' is new in this replace, but the new build uses '${tk.t}' near this edit`);
        continue;
      }
      const nn = topLevel(O, N, tk.t);
      if (nn) local.set(tk.t, nn);
      else check.push(`name '${tk.t}' not found in the new build by its old definition (kept as is: check what it is now)`);
    }
    // A name the replace declares that the new build now uses near the edit, where the old build did not: the new
    // game code may be captured by it, or may capture it.
    for (const n of keep) if (nearOld !== null && word(n).test(nearNew) && !word(n).test(nearOld)) check.push(`the replacement declares ${n}, which the new build now uses near this edit`);
    // A rename onto a name the replace binds itself makes two things share one name: for every game name the find
    // gives (used in the replace or not: the code around it keeps it), and every name the replace uses.
    const clashes = new Set();
    for (const [a, to] of local) if (a !== to && keep.has(to)) clashes.add(`renamed ${a}->${to}, but the replacement declares its own ${to}`);
    for (const tk of free) {
      const to = local.get(tk.t);
      if (!to || to === tk.t) continue;
      const inHelper = scopes.find(s => tk.at >= s.start && tk.at < s.end);
      if (inHelper?.names.has(to)) clashes.add(`renamed ${tk.t}->${to}, but helper ${inHelper.name} declares its own ${to}`);
    }
    check.push(...clashes);
    // Names from the find are game names even when the replace re-declares them (e.g. it rewrites `function P7(`).
    // One-letter names are mostly locals of one function: carried to other edits and the tests only when the old
    // bundle defines them at its top level.
    for (const [a, b] of local) {
      if (a === b || !(names.includes(a) || !keep.has(a))) continue;
      if (a.length > 1 || (oldWords.get(`${patch.bundle}:once:${a}`) ?? oldWords.set(`${patch.bundle}:once:${a}`, definedOnceInOld(a)).get(`${patch.bundle}:once:${a}`))) (globalMap[a] ||= new Set()).add(b);
    }
    const newFind = hits[0][0], newReplace = rename(e.replace, local, keep, scopes);
    if (N.indexOf(newFind) !== N.lastIndexOf(newFind)) fail.push('new find occurs more than once in the bundle');
    const dist = Math.abs(lo + hits[0].index - aNew);
    if (dist > near) fail.push(`find is ${dist} chars from the anchor (near ${near})`);
    verdict({ ...e, find: newFind, replace: newReplace }, [...local].filter(([a, b]) => a !== b).map(([a, b]) => `${a}->${b}`));
  }
  const target = join(outDir, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify({ ...patch, edits }, null, 2) + '\n');
  report.push(`${patch.id}\n  ${notes.join('\n  ')}`);
}
if (testsDir) {
  const O = cache['osimulation-worker.bundle.js'] ||= bundle(oldB, 'simulation-worker.bundle.js');
  const N = cache['nsimulation-worker.bundle.js'] ||= bundle(newB, 'simulation-worker.bundle.js');
  mkdirSync(join(outDir, 'tests'), { recursive: true });
  const mapped = new Map(Object.entries(globalMap).filter(([, s]) => s.size === 1).map(([a, s]) => [a, [...s][0]]));
  const lookup = name => {
    if (mapped.has(name)) return mapped.get(name);
    const n = topLevel(O, N, name); if (n) mapped.set(name, n); return n;
  };
  for (const f of readdirSync(testsDir).filter(f => f.endsWith('.mjs'))) {
    const src = readFileSync(join(testsDir, f), 'utf8'), toks = tokens(src), notes = [];
    if (toks.some(tk => tk.open) || toks.map(tk => tk.t).join('') !== src) { // misread: never rewritten
      rmSync(join(outDir, 'tests', f), { force: true }); // (nor an older output of it left to run)
      report.push(`tests/${f}: FAIL not written: the tool cannot read this file exactly (port it by hand)`);
      continue;
    }
    const strs = toks.map((tk, k) => ({ tk, k })).filter(({ tk }) => tk.kind === 'str').map(s => {
      const q = !s.tk.tpl && (s.tk.t[0] === '"' || s.tk.t[0] === "'") ? s.tk.t[0] : ''; // template text is unquoted, even when it starts with '
      return { ...s, q, body: q ? s.tk.t.slice(1, -1) : s.tk.t };
    });
    // 1. The file's game names, found where a string uses them as code: (a) stub parameters of `new Function(...)`
    // (every quoted argument before the body), any case; (b) a name followed by ( or = (not ==), or after
    // function/var/let/const/return, if minified-looking (an upper-case letter, digit, $ or _), used by the patches,
    // or one of the few lower-case game names tests use (TEST_NAMES). A name merely quoted (a fixture id such as
    // 'p1') or written in message text is not one of them.
    const TEST_NAMES = new Set(['sog', 'or']);
    const fileMap = new Map(), params = new Set(), bodyParams = new Map();
    for (let k = 0; k < toks.length; k++) {
      if (toks[k].t !== 'Function' || !/^\s+$/.test(toks[k - 1]?.t || '') || toks[k - 2]?.t !== 'new' || toks[k + 1]?.t !== '(') continue;
      const args = [];
      for (let m = k + 2; m < toks.length && (toks[m].kind === 'str' || /^[\s,]+$/.test(toks[m].t)); m++) if (toks[m].kind === 'str') args.push(m);
      const end = args.length ? toks.slice(args.at(-1) + 1).find(tk => !/^[\s,]+$/.test(tk.t)) : null;
      let body = [];
      if (end?.t === ')') body = [args.pop()]; // the last quoted argument is the body itself
      else if (end?.t === '`') { // or a template literal: every piece of its text up to the closing backtick
        let m = toks.indexOf(end, args.length ? args.at(-1) + 1 : k + 2) + 1;
        for (; m < toks.length && toks[m].t !== '`'; m++) if (toks[m].kind === 'str' && toks[m].tpl) body.push(m);
      }
      for (const m of args) params.add(m);
      // The body's uses of those parameters are code too, whatever their case: `new Function('or', 'return x||or')`.
      const names = new Set(args.map(m => toks[m].t.slice(1, -1)));
      for (const m of body) bodyParams.set(m, names);
    }
    // A name the test uses as code but the tool cannot map stays; when the new build defines that same name, it is
    // most likely something else now: reported.
    const unmapped = new Set();
    const learn = w => {
      if (fileMap.has(w) || KEYWORDS.has(w) || own(w) || unmapped.has(w)) return;
      const n = lookup(w);
      if (n) fileMap.set(w, n);
      else {
        unmapped.add(w);
        if (new RegExp(`function ${esc(w)}\\(|(?<![\\w$.])${esc(w)}=(?!=)`).test(N)) notes.push(`WARN ${w} kept: not found in the new build by its old definition, and the new build defines its own ${w} (check what it is now)`);
      }
    };
    const candidate = w => !KEYWORDS.has(w) && !own(w) && (/[A-Z0-9$_]/.test(w) || globalMap[w] || TEST_NAMES.has(w));
    // (c) a whole string that is a minified-looking name passed as an argument of a call (`fnSrc(text, 'IoB')`): the
    // nearest unclosed bracket before it is a ( that follows a name.
    const callArg = k => {
      let depth = 0;
      for (let m = k - 1; m >= 0; m--) {
        const t = toks[m].t;
        if (toks[m].kind === 'str') continue;
        if (t === ')' || t === ']' || t === '}') depth++;
        else if (t === '(' || t === '[' || t === '{') { if (depth--) continue; return t === '(' && /^[A-Za-z_$][\w$]*$/.test(toks[m - 1]?.t || ''); }
        else if (!depth && t === ';') return false;
      }
      return false;
    };
    for (const s of strs) {
      if (params.has(s.k) && /^[A-Za-z_$][\w$]{0,3}$/.test(s.body)) { learn(s.body); continue; }
      if (s.q && /^[A-Za-z_$][\w$]{0,3}$/.test(s.body) && /[A-Z$_]/.test(s.body) && candidate(s.body) && callArg(s.k)) { learn(s.body); continue; }
      for (const m of s.body.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]{0,3})(?=\(|=(?!=))/g)) if (candidate(m[1])) learn(m[1]);
      // (In template text, code the test runs itself, a name after var/let/const is that code's own local.)
      const decl = s.tk.tpl ? /\b(?:function|return)\s+([A-Za-z_$][\w$]{0,3})(?![\w$])/g : /\b(?:function|var|let|const|return)\s+([A-Za-z_$][\w$]{0,3})(?![\w$])/g;
      for (const m of s.body.matchAll(decl)) if (candidate(m[1])) learn(m[1]);
    }
    // 2. A string that is a piece of the old bundle (a search string the test slices by) becomes the matching piece
    // of the new bundle when that match is unique; its two-or-more-character names join the file's names unless they
    // are known already; a piece whose names contradict a known one is not used (reported) and its names are renamed one by one. Changed one-letter locals are reported:
    // stub parameter lists that name them are not rewritten.
    const piece = new Map();
    for (const s of strs) {
      if (s.body.length < 12 || params.has(s.k) || O.indexOf(s.body) < 0) continue;
      const { rx, names } = findPattern(s.body);
      if (!names.length) continue;
      const found = [...N.matchAll(new RegExp(rx, 'g'))];
      if (found.length !== 1) continue;
      const got = names.map((n, i) => [n, found[0].groups[`g${i}`]]);
      const clash = got.find(([n, nn]) => n.length > 1 && fileMap.has(n) && fileMap.get(n) !== nn);
      if (clash) { notes.push(`WARN ${clash[0]}: ${fileMap.get(clash[0])} by definition, ${clash[1]} in '${s.body.slice(0, 40)}' (piece not used; renamed by name)`); continue; }
      piece.set(s.k, found[0][0]);
      for (const [n, nn] of got) {
        if (n.length === 1) { if (nn !== n) notes.push(`WARN one-letter name ${n}->${nn} in '${s.body.slice(0, 40)}'`); continue; }
        if (!fileMap.has(n)) fileMap.set(n, nn);
      }
    }
    // 3. Rewrite: every occurrence of a file name in string and template text, as a whole name and not as an object
    // key or label (`bYB:`, 'K1: ...'), including message text and stub parameters; bundle pieces as matched. A
    // lower-case name changes only where it is code: a stub parameter, or followed by ( or =, or after
    // function/var/let/const/return. One pass, so a new name is
    // never mapped again.
    const changes = new Map();
    // Whether the name at `at` sits directly in an object literal: the nearest unclosed bracket is a { that starts an
    // expression (after ( [ , = : ? return, or at the start), not a block or function body (after ) { ; or =>).
    const inObject = (body, at) => {
      let depth = 0;
      for (let m = at - 1; m >= 0; m--) {
        const c = body[m];
        if (c === ')' || c === ']' || c === '}') depth++;
        else if (c === '(' || c === '[' || c === '{') {
          if (depth--) continue;
          return c === '{' && /(?:^|[([,=:?]|\breturn)\s*$/.test(body.slice(0, m)) && !/=>\s*$/.test(body.slice(0, m));
        }
      }
      return false;
    };
    // An object key or label is a name followed by : (not ::) at the start of the text or after { or , (a ternary's
    // `?A9B:` is code and is renamed). A name with no upper-case letter, $ or _ (`or`, `wa`, `p1`) also reads as a
    // word or a fixture value, and so does a one-letter name in a quoted string (a fixture key 'X', a label
    // 'A Austria'): those change only where they are code. A name renamed in some places of one text and kept in others
    // is reported: in code the test runs, that leaves two names for one thing.
    const swap = (body, param, quoted) => {
      const renamed = new Set(), kept = new Set();
      const out = body.replace(/(?<![\w$.])([A-Za-z_$][\w$]{0,3})(?![\w$])/g, (w, _, at) => {
        const n = fileMap.get(w); if (!n || n === w) return w;
        if (/^\s*:(?!:)/.test(body.slice(at + w.length)) && /(?:^|[{,])\s*$/.test(body.slice(0, at))) return w;
        const shorthand = /^\s*[,}]/.test(body.slice(at + w.length)) && /[{,]\s*$/.test(body.slice(0, at)) && inObject(body, at);
        if (((quoted && w.length === 1) || !/[A-Z$_]/.test(w)) && param !== true && !param?.has?.(w) && !/^(?:\(|=(?!=))/.test(body.slice(at + w.length)) &&
          !/\b(?:function|var|let|const|return)\s+$/.test(body.slice(0, at))) { kept.add(w); return w; }
        renamed.add(w); changes.set(w, n); return shorthand ? `${w}:${n}` : n; // a shorthand property keeps its key: {o5} -> {o5:ZZ9}
      });
      for (const w of renamed) if (kept.has(w)) notes.push(`WARN ${w}->${fileMap.get(w)} in some places of '${body.trim().slice(0, 40)}' but kept in others (check by hand)`);
      return out;
    };
    const strAt = new Map(strs.map(s => [s.k, s]));
    const out = toks.map((tk, k) => {
      const s = strAt.get(k); if (!s) return tk.t;
      if (piece.has(k)) { const t = piece.get(k); if (t !== s.body) changes.set(s.body.slice(0, 24), t.slice(0, 24)); return s.q + t + s.q; }
      return s.q + swap(s.body, params.has(k) || bodyParams.get(k), !!s.q) + s.q;
    }).join('');
    writeFileSync(join(outDir, 'tests', f), out);
    report.push(`tests/${f}: ${changes.size ? [...changes].map(([a, b]) => `${a}->${b}`).join(' ') : 'no renames'}${notes.length ? `\n  ${notes.join('\n  ')}` : ''}`);
  }
}
const total = tally.ok + tally.CHECK + tally.FAIL;
if (total) report.push(`\n${total} edits: ${tally.ok} ok, ${tally.CHECK} CHECK, ${tally.FAIL} FAIL. Port every FAIL by hand and look at every CHECK before you trust it.`);
const flat = Object.fromEntries(Object.entries(globalMap).map(([a, s]) => [a, [...s].join('|')]));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'name-map.json'), JSON.stringify(flat, null, 1) + '\n');
writeFileSync(join(outDir, 'report.txt'), report.join('\n') + '\n');
console.log(report.join('\n'));
