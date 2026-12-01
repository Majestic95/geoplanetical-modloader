// Regression test for tools/port-patches.mjs on fixture bundles: the minified names a test file keeps inside strings
// (search strings, stub parameters of new Function, template text, error text) are renamed on a port, and quoted
// fixture ids and words are not. Cases from the 26311815 -> 26318758 port, which needed hand fixes.
// Usage: node tools/test-port-patches.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(new URL('./port-patches.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'port-test-'));
// The same code in two builds, every game name renamed (old -> new): JLB->zLB, A9B->r9B, VAg->CBg, wa->ra, p1->m1,
// or->xr, hLB->xLB, OLB->SLB, qnA->FnA; kmA unchanged.
const game = n => `var ${n.X}=3;var ${n.A9B}=.25,kmA=7;function ${n.JLB}(A,B){return A>B?A-B*.31:0}function ${n.VAg}(A){let B=A*.6;return 1-${n.A9B}*B}` +
  `function ${n.wa}(A){return A+19.5}function ${n.p1}(){return"plant-x"}function ${n.or}(A,B){return A||B||83}` +
  `function ${n.hLB}(A,B){A.q=B}function ${n.OLB}(A,B){A.w=B*2}function ${n.qnA}(A){A.z=4}` +
  `function host(A,B,Q){let r={},g=Q;B&&(${n.hLB}(r,g),${n.OLB}(r,g),${n.qnA}(r));return r}`;
const OLD = { X: 'X', JLB: 'JLB', A9B: 'A9B', VAg: 'VAg', wa: 'wa', p1: 'p1', or: 'or', hLB: 'hLB', OLB: 'OLB', qnA: 'qnA' };
const NEW = { X: 'z', JLB: 'zLB', A9B: 'r9B', VAg: 'CBg', wa: 'ra', p1: 'm1', or: 'xr', hLB: 'xLB', OLB: 'SLB', qnA: 'FnA' };
// A second bundle for the patch checks, where the locals are renamed too (A,B,Q -> e,t,a; i -> h), as a minifier does.
// Zq exists only in the old build.
const war = {
  1: 'var Ab=.5;function Zq(A){return A+1}function JLB(A,B){let Q=A*2;return A>B?A-B*.31:Q}' +
    'function cost(A){return{...A,total:A.n*Ab}}function seven(A){let i=A.list.filter(u=>u.ok).slice(0,3);return i}',
  2: 'var Xy=.5;function zLB(e,t){let a=e*2;return e>t?e-t*.31:a}' +
    'function cost(e){return{...e,total:e.n*Xy}}function seven(e){let h=e.list.filter(u=>u.ok).slice(0,3);return h}',
};
for (const [b, n] of [['1', OLD], ['2', NEW]]) {
  mkdirSync(join(dir, 'decompiled', `app-${b}`, 'renderer'), { recursive: true });
  writeFileSync(join(dir, 'decompiled', `app-${b}`, 'renderer', 'simulation-worker.bundle.js'), game(n));
  writeFileSync(join(dir, 'decompiled', `app-${b}`, 'renderer', 'war-theatre-worker.bundle.js'), war[b]);
}
// The patch cases, each with the replace text the port must give and the verdict it must report.
const CASES = [
  { what: "a helper's own names stay (parameters and locals that share the game's old local names)", anchor: '*.31:',
    find: 'return A>B?A-B*.31:Q}', replace: 'return __mymodH(A,B)+Q}function __mymodH(A,B){let e=A-B;return e>0?e:0}',
    want: 'return __mymodH(e,t)+a}function __mymodH(A,B){let e=A-B;return e>0?e:0}', verdict: 'ok' },
  { what: 'a name after a spread is renamed', anchor: 'total:',
    find: 'return{...A,total:A.n*Ab}', replace: 'return{...A,total:A.n*Ab*2}', want: 'return{...e,total:e.n*Xy*2}', verdict: 'ok' },
  { what: 'a rename onto a name the replace declares is reported', anchor: '.slice(0,3)',
    find: 'let i=A.list.filter(u=>u.ok).slice(0,3);return i}', replace: 'let i=A.list.filter(u=>u.ok).slice(0,3),h=i.length;return h?i:[]}',
    verdict: 'CHECK', reason: 'renamed i->h, but the replacement declares its own h' },
  { what: 'a game name the new build does not have is reported, not ok', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:Zq(A.n)*Ab}', verdict: 'CHECK', reason: "name 'Zq' not found" },
  { what: "the environment's names, the replace's own new names and a key at the start are not reported", anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:($k4=A.n,console.log($k4),$k4*Ab),Ab(){return 1},get Ab(){return 2}}',
    want: 'total:($k4=e.n,console.log($k4),$k4*Xy),Ab(){return 1},get Ab(){return 2}}', verdict: 'ok' },
  { what: 'a regular expression with a quote is read as one piece', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:/["]/.test(A.n)?0:A.n*Ab}', want: 'total:/["]/.test(e.n)?0:e.n*Xy}', verdict: 'ok' },
  { what: 'a game local a helper reads, renamed onto a name the replace declares, is reported', anchor: '.slice(0,3)',
    find: '.slice(0,3);return i}', replace: '.slice(0,3);let h=5;function __mymodK(){return i}return __mymodK()+h}',
    verdict: 'CHECK', reason: 'renamed i->h, but the replacement declares its own h' },
  { what: "an arrow parameter that shares its name with a game local the replace also reads is reported", anchor: '*.31:',
    find: 'return A>B?A-B*.31:', replace: 'return [A].filter(Q=>Q>0).length?A-B*.31+Q:', verdict: 'CHECK', reason: 'the replacement declares Q' },
  { what: 'a game name the find renames onto a name the replace declares is reported, used in the replace or not', anchor: '*.31:',
    find: 'return A>B?A-B*.31:Q}', replace: 'let t=9;return A+t+Q}', verdict: 'CHECK', reason: 'renamed B->t, but the replacement declares its own t' },
  { what: 'a division after a postfix ++ is not a regular expression', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:(A.n++/Ab/2)}', want: 'total:(e.n++/Xy/2)}', verdict: 'ok' },
  { what: 'a shorthand property keeps its key', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:({A}).A.n*Ab}', want: 'total:({A:e}).A.n*Xy}', verdict: 'ok' },
  { what: 'a replace that starts with name: is reported when the find does not', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'Ab:A.n*Ab}', verdict: 'CHECK', reason: 'starts with Ab:' },
  { what: 'a name on the line after a break is a new statement, not a label', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:(()=>{for(;;){break\nAb}return A.n*Ab})()}', want: 'total:(()=>{for(;;){break\nXy}return e.n*Xy})()}', verdict: 'ok' },
  { what: 'a shorthand with a default keeps its key', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:(({A=1})=>A)(A)*Ab}', want: 'total:(({A:e=1})=>e)(e)*Xy}', verdict: 'ok' },
  { what: 'a division after a .with(...) member is not a regular expression', anchor: 'total:',
    find: 'total:A.n*Ab}', replace: 'total:[A].with(0,A)/2+A.n/Ab}', want: 'total:[e].with(0,e)/2+e.n/Xy}', verdict: 'ok' },
  { what: "a generator helper's own names stay", anchor: '*.31:',
    find: 'return A>B?A-B*.31:Q}', replace: 'return __mymodG(A)+Q}function* __mymodG(A){yield A}',
    want: 'return __mymodG(e)+a}function* __mymodG(A){yield A}', verdict: 'ok' },
];
mkdirSync(join(dir, 'mod', 'patches'), { recursive: true });
writeFileSync(join(dir, 'mod', 'mod.json'), JSON.stringify({ patches: ['patches/p.json'] }));
writeFileSync(join(dir, 'mod', 'patches', 'p.json'), JSON.stringify({ id: 'p', bundle: 'war-theatre-worker.bundle.js',
  edits: CASES.map(({ anchor, find, replace }) => ({ anchor, find, replace })) }));
mkdirSync(join(dir, 'tests'), { recursive: true });
const testSrc = [
  "const re = /[<\"]|\\$\\{/, quote = '\"';", // a regular expression holding a quote, before the strings below
  "const fixture = { key: 'X' }, label = 'X Austria', stubX = new Function('X', 'return X+1');",
  "if (ok) /[\"]/.test(s);", // a regular expression right after the ) of an if
  "const s = text.indexOf('function JLB('), b = text.indexOf(':0}', s) + 3;",
  "if (s < 0) throw new Error('user-cost rate function (JLB) not found');",
  "const f = new Function(`${text.slice(s, b)};return {bYB: JLB, rates: null};`)();",
  "const c = text.indexOf('A9B='), i = text.indexOf('function VAg(', c);",
  "const src = text.slice(i, text.indexOf('}', text.indexOf('return 1-A9B', i)) + 1);",
  "const g = new Function('A9B', 'wa', 'or', `return (${src})`)(0.25, x => x, (a, b) => a || b);",
  "const k = text.indexOf('B&&(hLB(r,g),OLB(r,g),qnA(r)');",
  "const plant = { id: 'p1', fuel: 'or' }, msg = 'one or two plants (p1) failed', key = 'kmA';",
  "const h = new Function('wa', 'return wa(1)');",
  "const note = `${who}'s debt rose by the bond`;",
  "const pick = new Function('A9B', 'JLB', 'return A>1?A9B:JLB;');",
  "const stub = new Function('p1', 'return p1()');",
  "const P = new Function('JLB', 'A9B', 'return {snap:1,JLB,A9B}');",
  "const src2 = fnSrc(text, 'VAg');",
  "const lo = new Function('or', 'p1', 'return x||or||2*p1');",
  "const blk = new Function('A9B', 'return function(){return 1,A9B}');",
  "const tb = new Function('or', `return x||or`);",
].join('\n') + '\n';
writeFileSync(join(dir, 'tests', 'case.test.mjs'), testSrc);

const out = join(dir, 'out');
let report;
try {
  report = execFileSync(process.execPath, [tool, '--own', '__mymod', '1', '2', join(dir, 'mod'), out, join(dir, 'tests')],
    { env: { ...process.env, PORT_DECOMPILED: join(dir, 'decompiled') }, encoding: 'utf8' });
} catch (e) { console.log(e.stdout, e.stderr); rmSync(dir, { recursive: true, force: true }); process.exit(1); }
const got = readFileSync(join(out, 'tests', 'case.test.mjs'), 'utf8');
const ported = JSON.parse(readFileSync(join(out, 'patches', 'p.json'), 'utf8')).edits;
rmSync(dir, { recursive: true, force: true });

let failures = 0, checks = 0;
const has = (text, what) => { checks++; if (!got.includes(text)) { failures++; console.log(`FAIL ${what}: missing ${text}`); } };
const lacks = (text, what) => { checks++; if (got.includes(text)) { failures++; console.log(`FAIL ${what}: still ${text}`); } };
has("text.indexOf('function zLB(')", 'search string with a function name');
has('(zLB) not found', 'error text names the function (a3-c17)');
has('return {bYB: zLB, rates: null};', 'template text: a name followed by a comma (a3-c17); the key stays');
has("text.indexOf('r9B=')", 'search string with an assignment');
has("text.indexOf('return 1-r9B', i)", 'search string with a name after an operator (e13)');
has("new Function('r9B', 'ra', 'xr',", 'stub parameters, lower-case ones included (c6, a5-c9)');
has("text.indexOf('B&&(xLB(r,g),SLB(r,g),FnA(r)')", 'a piece of the bundle becomes the new piece');
has("{ id: 'p1', fuel: 'or' }", 'a quoted fixture id and word stay (e4), even when the file uses the name as code');
has("'one or two plants (p1) failed'", 'message text: a lower-case word stays; a name never seen as code stays');
has("key = 'kmA'", 'an unchanged name stays');
has("new Function('ra', 'return ra(1)')", 'a quoted body: its parameter list and the call inside it');
has("`${who}'s debt rose by the bond`", "template text starting with ' is not a quoted string (w3)");
has("new Function('r9B', 'zLB', 'return A>1?r9B:zLB;')", 'a ternary in a stub body: the name before : is code, not a key');
has("new Function('m1', 'return m1()')", 'a name with a digit is renamed where it is code');
has("'return {snap:1,JLB:zLB,A9B:r9B}'", 'a shorthand property keeps its key');
has("fnSrc(text, 'CBg')", 'a name passed as a string argument of a call is renamed (k4)');
has("new Function('xr', 'm1', 'return x||xr||2*m1')", 'lower-case stub parameters are renamed in their body too');
has("new Function('xr', `return x||xr`)", 'a template-literal body: its lower-case parameter is renamed inside it');
has("'return function(){return 1,r9B}'", 'a name in a function body is not taken for a shorthand property');
lacks("('JLB'", 'no old stub name left');
has("const re = /[<\"]|\\$\\{/, quote = '\"';", 'a regular expression with a quote stays as it is');
checks++; if (got.split('\n').length !== testSrc.split('\n').length || got.endsWith('`')) { failures++; console.log('FAIL the test file keeps its shape (no stray backtick)'); }
has("{ key: 'X' }, label = 'X Austria'", "a one-letter fixture key and label stay ('X' is a game name)");
has("new Function('z', 'return z+1')", 'a one-letter stub parameter is renamed');
has('if (ok) /["]/.test(s);', 'a regular expression after if (...) is read as one, and the file is written');

// Patch edits: the replace text and one verdict per edit.
const verdicts = [...report.matchAll(/^\s+edit (\d+): (ok|CHECK|FAIL)([^\n]*(?:\n\s{4}- [^\n]*)*)/gm)];
CASES.forEach((c, i) => {
  const v = verdicts.filter(m => +m[1] === i + 1);
  checks++;
  if (v.length !== 1 || v[0][2] !== c.verdict || (c.reason && !v[0][3].includes(c.reason))) {
    failures++; console.log(`FAIL patch: ${c.what}: verdict ${v.map(m => m[2] + m[3]).join(' | ') || 'none'}, expected ${c.verdict}${c.reason ? ` (${c.reason})` : ''}`);
  }
  if (c.want) { checks++; if (ported[i].replace !== c.want) { failures++; console.log(`FAIL patch: ${c.what}: got ${ported[i].replace}`); } }
});
checks++; if (!/16 edits: 10 ok, 6 CHECK, 0 FAIL/.test(report)) { failures++; console.log('FAIL the report ends with the count of each verdict'); }
console.log(report.trim().split('\n').filter(l => l.startsWith('tests/') || l.startsWith('  ')).join('\n'));
console.log(failures ? `${failures} of ${checks} checks FAILED` : `all ${checks} checks passed`);
process.exit(failures ? 1 : 0);
