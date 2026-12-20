// Checks for campaign rules and order choices (mod format 4, patcher/page-options.mjs): what mod.json may declare and
// what is refused (each message naming the file), the code the loader writes into a page shaped like the game's (game
// build 27533061), how the order panel behaves with it, run in a sandbox with the game's functions stubbed, and the
// check against the simulation's rules table.
// Usage: node patcher/test-page-options.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { buildBundle, bundlesFor, HANDLER_POSTLUDE } from './patch-engine.mjs';
import { PAGE_BUNDLE } from './page-text.mjs';
import { checkSimulationRules, ruleEntry, SIMULATION_BUNDLE } from './page-options.mjs';
import { loadMods, scanMods, FORMAT } from './mods.mjs';

let failures = 0;
async function expect(name, fn, { throws = null, check = null } = {}) {
  let out, err = null;
  try { out = await fn(); } catch (e) { err = e; }
  const ok = throws ? err && throws.test(err.message) : !err && (!check || check(out));
  if (!ok) { failures++; console.log(`FAIL ${name}: ${err ? err.message : JSON.stringify(out)?.slice(0, 300)}`); }
  else console.log(`ok   ${name}`);
}

// ---- Declarations in mod.json -------------------------------------------------------------------------------------
const both = (en, fr = `FR ${en}`) => ({ en, fr });
const RULE = {
  id: 'testPace', choices: ['original', 'standard', 'rapid'], default: 'standard', fixedAtStart: true,
  name: both('Building pace'), description: both('How fast public buildings can go up. R&D counts.'),
  choiceNames: { original: both('Original'), standard: both('Standard'), rapid: both('Rapid') },
};
const CHOICE = {
  order: 'publicFacilities', option: 'pace', choices: ['normal', 'fast'], default: 'normal',
  name: both('Pace'), choiceNames: { normal: both('Normal'), fast: both('Fast') },
  onlyWhen: { rule: 'testPace', is: ['standard', 'rapid'] },
};
const manifest = (extra = {}) => ({ id: 'settings', name: 'Settings', version: '1.0.0', description: 'D', format: 4, builds: ['1'],
  campaignRules: [RULE], orderChoices: [CHOICE], ...extra });

const root = mkdtempSync(join(tmpdir(), 'gpml-options-'));
let n = 0;
const readOne = json => {
  const dir = join(root, `case${n++}`, 'm');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'mod.json'), JSON.stringify(json));
  return loadMods(join(dir, '..'))[0];
};
const NAMES_FILE = /mod\.json/;
const refused = (name, json, re) => expect(name, () => readOne(json), { throws: new RegExp(`mod\\.json.*${re.source}`) });

await expect('this loader reads format 4', () => FORMAT, { check: f => f === 4 });
await expect('a format-4 mod with rules and a choice and no patches loads', () => readOne(manifest()),
  { check: m => m.campaignRules.length === 1 && m.orderChoices.length === 1 && m.patches.length === 0 && m.scripts.length === 0 });
await expect('the lists are always present, empty, on an older mod', () => {
  const dir = join(root, 'older', 'm');
  mkdirSync(join(dir, 'patches'), { recursive: true });
  writeFileSync(join(dir, 'patches', 'p.json'), JSON.stringify({ id: 'p', effect: 'E', bundle: 'simulation-worker.bundle.js', edits: [{ anchor: 'a', find: 'b', replace: 'c' }] }));
  writeFileSync(join(dir, 'mod.json'), JSON.stringify({ id: 'old', name: 'O', version: '1', description: 'D', builds: ['1'], patches: ['patches/p.json'] }));
  return loadMods(join(dir, '..'))[0];
}, { check: m => Array.isArray(m.campaignRules) && !m.campaignRules.length && Array.isArray(m.orderChoices) && !m.orderChoices.length });
await refused('rules need format 4', manifest({ format: 3 }), /campaignRules needs mod format 4/);
await refused('a duplicate rule id', manifest({ campaignRules: [RULE, RULE] }), /declared twice/);
await refused('a default not among the choices', manifest({ campaignRules: [{ ...RULE, default: 'fast' }] }), /default.*not one of the choices/);
await refused('HTML in a label', manifest({ campaignRules: [{ ...RULE, name: both('<img src=x onerror=alert(1)>') }] }), /may not contain a "<"/);
await refused('an entity in a label', manifest({ campaignRules: [{ ...RULE, name: both('a &lt;b') }] }), /HTML entity/);
await refused('a double quote in a label', manifest({ orderChoices: [{ ...CHOICE, name: both('say "x"') }] }), /double quote/);
await refused('a brace in a label', manifest({ campaignRules: [{ ...RULE, description: both('{n} more') }] }), /"\{" or "\}"/);
await refused('a line break in a label', manifest({ campaignRules: [{ ...RULE, description: both('one\ntwo') }] }), /line break/);
await refused('a direction character in a label', manifest({ campaignRules: [{ ...RULE, name: both(`a${String.fromCharCode(0x202e)}b`) }] }), /direction character/);
await refused('an invisible character in a label', manifest({ campaignRules: [{ ...RULE, name: both(String.fromCharCode(0x200b)) }] }), /invisible/);
await refused('an Arabic letter mark in a label', manifest({ campaignRules: [{ ...RULE, name: both(`a${String.fromCharCode(0x61c)}b`) }] }), /direction character/);
await refused('a choice named like the rule\'s own text', manifest({ campaignRules: [{ ...RULE, choices: ['name', 'other'], default: 'other', choiceNames: { name: both('A'), other: both('B') } }] }), /rule's own text/);
await refused('a missing French text', manifest({ campaignRules: [{ ...RULE, name: { en: 'x' } }] }), /missing field "fr"/);
await refused('another language', manifest({ campaignRules: [{ ...RULE, name: { en: 'x', fr: 'y', de: 'z' } }] }), /unknown field "de"/);
await refused('a name too long', manifest({ campaignRules: [{ ...RULE, name: both('x'.repeat(81)) }] }), /longer than 80/);
await refused('choice names must match the choices', manifest({ campaignRules: [{ ...RULE, choiceNames: { original: both('O'), standard: both('S') } }] }), /missing field "rapid"/);
await refused('a rule that can change in play', manifest({ campaignRules: [{ ...RULE, fixedAtStart: false }] }), /fixedAtStart.*must be true/);
await refused('a rule id that is not a name', manifest({ campaignRules: [{ ...RULE, id: 'bad-id' }] }), /id: "bad-id" must match/);
await refused('a rule id every object has', manifest({ campaignRules: [{ ...RULE, id: 'toString' }] }), /"toString" is a name every object has/);
await refused('a value every object has', manifest({ campaignRules: [{ ...RULE, choices: ['constructor', 'b'], default: 'b',
  choiceNames: { constructor: both('C'), b: both('B') } }] }), /"constructor" is a name every object has/);
await refused('a rule id named prototype', manifest({ campaignRules: [{ ...RULE, id: 'prototype' }], orderChoices: [] }), /"prototype" is a name every object has/);
await refused('a rule choice named like the rule\'s own text', manifest({ campaignRules: [{ ...RULE, choices: ['name', 'b'], default: 'b', choiceNames: { name: both('N'), b: both('B') } }] }), /"name" is a name the rule's own text uses/);
await refused('a value that is not a name', manifest({ campaignRules: [{ ...RULE, choices: ['a b', 'c'], default: 'c' }] }), /"a b" must match/);
await refused('one choice is not a choice', manifest({ campaignRules: [{ ...RULE, choices: ['only'], default: 'only' }] }), /2 to 8 values/);
await refused('an unknown field in a rule', manifest({ campaignRules: [{ ...RULE, startOnly: true }] }), /unknown field "startOnly"/);
await refused('an order not on the list', manifest({ orderChoices: [{ ...CHOICE, order: 'deleteSave' }] }), /not an order a mod can add a choice to/);
await refused('an option the game reads itself', manifest({ orderChoices: [{ ...CHOICE, option: 'countryKey' }] }), /a name the game itself uses/);
await refused('an option named like a prototype member', manifest({ orderChoices: [{ ...CHOICE, option: 'constructor' }] }), /a name the game itself uses/);
await refused('two choices on one order', manifest({ orderChoices: [CHOICE, CHOICE] }), /a second choice/);
await refused('onlyWhen with no values', manifest({ orderChoices: [{ ...CHOICE, onlyWhen: { rule: 'testPace', is: [] } }] }), /non-empty list/);
await refused('patches still required without options', { id: 'x', name: 'X', version: '1', description: 'D', format: 4, builds: ['1'] }, /missing field "patches"/);
await expect('a broken declaration lists the mod as broken, naming the file', () => {
  const dir = join(root, 'scan');
  mkdirSync(join(dir, 'm'), { recursive: true });
  writeFileSync(join(dir, 'm', 'mod.json'), JSON.stringify(manifest({ campaignRules: [RULE, RULE] })));
  return scanMods(dir);
}, { check: r => !r.mods.length && r.broken.length === 1 && NAMES_FILE.test(r.broken[0].error) && r.broken[0].id === 'settings' });
rmSync(root, { recursive: true, force: true });

// ---- A page shaped like the game's (27533061): the same code at each place the loader changes ---------------------
const PAGE = [
  'var XMe={"menu.new":"Nouvelle partie"},tPe={"menu.new":"New game"};var E0={fr:XMe,en:tPe};',
  'var LANG="en";function o(k){let t=E0[LANG];return t&&k in t?t[k]:k in tPe?tPe[k]:k}',
  'var GUe=Object.freeze(["off","rare","normal","frequent"]),wf=Object.freeze({aiNuclearFirstUse:Object.freeze({type:"boolean",defaultValue:!1}),',
  'naturalDisasters:Object.freeze({type:"choice",values:GUe,defaultValue:"normal"}),worldBellicosity:Object.freeze({type:"choice",',
  'values:Object.freeze(["calm","normal","tense"]),defaultValue:"normal",startOnly:!0})}),j2e=Object.freeze(Object.keys(wf));',
  'var G2e=Object.freeze([Object.freeze({ruleId:"aiWarDeclarations",stem:"aiWars"}),Object.freeze({ruleId:"worldBellicosity",stem:"bellicosity"}),',
  'Object.freeze({ruleId:"aiChemicalUse",stem:"aiChemical",summarizeWhenEnabled:!0})]);',
  'var ZB=e=>[e.facilityId,e.units,e.scope,[...e.selected].sort().join(",")].join("|");',
  'function QB(e,t){e.innerHTML=t}class Oe{}',
  'Object.assign(Oe.prototype,{mountPublicFacilityDoor(e,t){},async _pfpRefresh(e=!0){let t=this._pfp,a=this.sim;',
  'let n=t.revision=(t.revision||0)+1,r=()=>this._pfp===t&&t.revision===n;t.loading=!0,t.quote=null;try{if(e){let s=await Ge(a,G.PUBLIC_FACILITY_PLANNER,{});',
  'if(!r())return;t.view=s}if(t.scope==="manual"&&!t.selected.size)return;',
  'let i=await Ge(a,G.PUBLIC_FACILITY_PLANNER,{quoteOnly:!0,facilityId:t.facilityId,units:t.units,provinceKeys:t.scope==="auto"?[]:[...t.selected]});',
  'if(!r())return;t.quote=i?.quote||null}finally{r()&&(t.loading=!1,this._pfpRenderOrder())}},',
  '_pfpRenderOrder(e=!1){let t=this.root,a=t,r=this._pfp,i=r?.quote;QB(a,`<div class="rr-phead">${o("menu.new")}</div>',
  '      <div class="sh-well ir-quote" aria-busy="${!!r.loading}"><b>${i?.totalCostBn??""}</b></div>',
  '      <button type="button" class="rr-drill pf-launch" data-pf-launch="1">${o(r.busy?"loading.status":"facilities.launch")}</button>`),',
  'r.busy&&a.querySelectorAll("button,input").forEach(g=>{g.disabled=!0})},',
  'async _pfpLaunch(){let r=this._pfp,w=this.sim;return Ee(w,"startPublicFacilityProgram",[r.facilityId,r.units,[...r.selected],r.quote.orderKey],{publicCommitment:{}})}});',
].join('');
const WORKER_TABLE = 'pR=Object.freeze({aiNuclearFirstUse:Object.freeze({type:"boolean",defaultValue:!1}),worldBellicosity:Object.freeze({type:"choice",' +
  'values:Object.freeze(["calm","normal","tense"]),defaultValue:"normal",startOnly:!0})';
const WORKER = (extra = '') => `var ${WORKER_TABLE}${extra}}),yGe=Object.freeze(Object.keys(pR));`;

const decl = (over = {}) => ({ id: 'settings', name: 'Settings', version: '1.0.0', builds: ['1'], patches: [], scripts: [],
  campaignRules: [RULE], orderChoices: [CHOICE], ...over });
const page = mods => buildBundle(PAGE, mods, { build: '1', bundle: PAGE_BUNDLE });
const body = r => r.text.slice(r.text.indexOf('\n') + 1, r.text.length - HANDLER_POSTLUDE.length);

await expect('no declarations: the page is not built at all', () => page([{ id: 'w', version: '1', builds: ['1'], patches: [], scripts: [] }]),
  { check: r => r === null });
await expect('bundlesFor names the page only for a mod with options', () => [bundlesFor([decl()]), bundlesFor([decl({ campaignRules: [], orderChoices: [] })])],
  { check: ([a, b]) => a.join() === PAGE_BUNDLE && b.length === 0 });
await expect('a mod made for another build is refused', () => page([decl({ builds: ['2'] })]), { throws: /made for game build 2, not 1/ });

const built = await (async () => page([decl()]))();
await expect('the page with options parses as a script, marker names the mod', () => built,
  { check: r => { new Function(body(r)); return r.loaded[0].options === true; } });

// Runs the built page with the game's functions stubbed: { ctx, calls, segments }.
function run(r, { rules = { testPace: 'standard' }, rulesFail = false, lang = 'en' } = {}) {
  const calls = [], segments = [];
  const el = () => ({ innerHTML: '', querySelector(sel) { return sel === '[data-gpml-choice]' && this.innerHTML.includes('data-gpml-choice') ? { sel } : null; }, querySelectorAll: () => [] });
  const ctx = {
    console, calls, segments,
    G: { PUBLIC_FACILITY_PLANNER: 'public.facilityPlanner', GAMEPLAY_RULES: 'rules.gameplay' },
    async Ge(session, view, params) {
      calls.push({ view, params });
      if (view === 'rules.gameplay') { if (rulesFail) throw new Error('no'); return { rules, seed0: 1 }; }
      return params.quoteOnly ? { quote: { ok: true, orderKey: params.pace ? 'k-fast' : 'k-normal', totalCostBn: params.pace ? 1.2 : 1 } } : { provinces: [] };
    },
    async Ee(session, method, args) { calls.push({ method, args }); return { ok: true }; },
  };
  runInNewContext(`${body(r)};LANG=${JSON.stringify(lang)};this.wf=wf;this.j2e=j2e;this.G2e=G2e;this.ZB=ZB;this.o=o;this.Oe=Oe;`, ctx);
  const ui = new ctx.Oe();
  zb = ctx.ZB;
  ui.root = el();
  ui.sim = {};
  ui._mountSegment = (e, options, value, onChange) => { segments.push({ options, value, onChange }); return { set() {} }; };
  ui._pfp = { facilityId: 'school', units: 5, scope: 'auto', selected: new Set() };
  return { ctx, ui, calls, segments };
}
let zb = null;
const quotes = calls => calls.filter(c => c.params?.quoteOnly).map(c => c.params);

await expect('rules: the table and the list hold the new rule, as the game writes its own', () => run(built).ctx,
  { check: c => c.wf.testPace?.defaultValue === 'standard' && Object.isFrozen(c.wf.testPace) && c.wf.testPace.startOnly === true &&
    c.j2e.at(-1) === 'testPace' && c.G2e.at(-1).ruleId === 'testPace' && c.G2e.at(-1).stem === 'testPace' && c.G2e.length === 4 &&
    !('summarizeWhenEnabled' in c.G2e.at(-1)) });
await expect('rules: the names in English and in French; another language shows the English', () => {
  const en = run(built).ctx.o, fr = run(built, { lang: 'fr' }).ctx.o, de = run(built, { lang: 'de' }).ctx.o;
  return [en('settings.gameplay.testPace.name'), fr('settings.gameplay.testPace.rapid'), de('settings.gameplay.testPace.desc'), en('menu.new')];
}, { check: v => v.join('|') === 'Building pace|FR Rapid|How fast public buildings can go up. R&D counts.|New game' });

await expect('order: shown under Standard, quote and order carry nothing until Fast is chosen, then both carry it', async () => {
  const { ui, calls, segments } = run(built);
  await ui._pfpRefresh(true);
  const shown = ui.root.innerHTML.includes('data-gpml-choice') && ui.root.innerHTML.includes('>Pace<');
  const first = segments.at(-1);
  await ui._pfpLaunch();
  const normalArgs = calls.at(-1).args;
  first.onChange('fast');
  await new Promise(r => setTimeout(r, 0));
  const fastQuote = quotes(calls).at(-1);
  const sigFast = zb(ui._pfp);
  await ui._pfpLaunch();
  const fastArgs = calls.at(-1).args;
  segments.at(-1).onChange('normal');
  await new Promise(r => setTimeout(r, 0));
  await ui._pfpLaunch();
  return { shown, labels: first.options.map(o => o.label).join(), value: first.value, rulesRead: calls[0].view, quote0: quotes(calls)[0],
    normalArgs, fastQuote, fastArgs, sigFast, backArgs: calls.at(-1).args, cost: ui._pfp.quote.totalCostBn };
}, { check: r => r.shown && r.labels === 'Normal,Fast' && r.value === 'normal' && r.rulesRead === 'rules.gameplay' && !('pace' in r.quote0) &&
  r.normalArgs.length === 4 && r.fastQuote.pace === 'fast' && r.fastQuote.facilityId === 'school' && r.fastArgs.length === 5 &&
  r.fastArgs[4] === 'fast' && r.fastArgs[3] === 'k-fast' && r.sigFast.endsWith('|fast') && r.backArgs.length === 4 && r.cost === 1 });
await expect('order: the rules are read once per opened panel', async () => {
  const { ui, calls } = run(built);
  await ui._pfpRefresh(true); await ui._pfpRefresh(true); await ui._pfpRefresh(false);
  return calls.filter(c => c.view === 'rules.gameplay').length;
}, { check: k => k === 1 });
for (const [label, opts] of [['under Original', { rules: { testPace: 'original' } }], ['when the rules cannot be read', { rulesFail: true }],
  ['in a campaign without the rule', { rules: {} }]]) {
  await expect(`order: hidden ${label}, and a chosen Fast is not sent`, async () => {
    const { ui, calls, segments } = run(built, opts);
    ui._pfp.__gpmlChoice = 'fast';
    await ui._pfpRefresh(true);
    await ui._pfpLaunch();
    return { html: ui.root.innerHTML, segments: segments.length, quote: quotes(calls).at(-1), args: calls.at(-1).args };
  }, { check: r => !r.html.includes('data-gpml-choice') && r.segments === 0 && !('pace' in r.quote) && r.args.length === 4 });
}
await expect('order: an older rules read failing after a newer one succeeded does not hide the control', async () => {
  const { ui, calls, ctx } = run(built);
  const ge = ctx.Ge;
  let first = true;
  ctx.Ge = async (sess, view, params) => {
    if (view === 'rules.gameplay' && first) { first = false; await new Promise(r => setTimeout(r, 30)); throw new Error('slow read failed'); }
    return ge(sess, view, params);
  };
  const older = ui._pfpRefresh(true);
  const newer = ui._pfpRefresh(true);
  await Promise.all([older, newer]);
  return { shown: ui.root.innerHTML.includes('data-gpml-choice'), rules: ui._pfp.__gpmlRules, reads: calls.filter(c => c.view === 'rules.gameplay').length };
}, { check: r => r.shown && r.rules?.testPace === 'standard' });
await expect('order: hidden after pricing Fast, the order does not send it', async () => {
  const { ui, calls } = run(built);
  await ui._pfpRefresh(true);
  ui._pfp.__gpmlChoice = 'fast';
  await ui._pfpRefresh(false);
  ui._pfp.__gpmlRules = { testPace: 'original' };
  await ui._pfpLaunch();
  return calls.at(-1).args;
}, { check: a => a.length === 4 });
await expect('order: a game whose query function is named like a short local still reads the rules', async () => {
  const r = buildBundle(PAGE.split('Ge(').join('x('), [decl()], { build: '1', bundle: PAGE_BUNDLE });
  const t = run(r);
  t.ctx.x = t.ctx.Ge;
  await t.ui._pfpRefresh(true);
  return t.ui.root.innerHTML.includes('data-gpml-choice');
}, { check: shown => shown === true });
await expect('order: a value from elsewhere is never sent', async () => {
  const { ui, calls } = run(built);
  await ui._pfpRefresh(true);
  ui._pfp.__gpmlQuoted = 'demolish';
  await ui._pfpLaunch();
  return calls.at(-1).args;
}, { check: a => a.length === 4 });
const ALWAYS = Object.fromEntries(Object.entries(CHOICE).filter(([k]) => k !== 'onlyWhen'));
const noCondition = page([decl({ campaignRules: [], orderChoices: [ALWAYS] })]);
await expect('order: without onlyWhen the control always shows and no rules are read', async () => {
  const { ui, calls } = run(noCondition, { rules: {} });
  await ui._pfpRefresh(true);
  return { shown: ui.root.innerHTML.includes('data-gpml-choice'), reads: calls.filter(c => c.view === 'rules.gameplay').length };
}, { check: r => r.shown && r.reads === 0 });
await expect('order: a choice alone (no rules) builds', () => noCondition, { check: r => !body(r).includes('testPace:Object.freeze') });

// Refusals at build.
await expect('a rule the game already has is refused', () => page([decl({ campaignRules: [{ ...RULE, id: 'worldBellicosity' }], orderChoices: [] })]),
  { throws: /already has a campaign rule "worldBellicosity"/ });
await expect('two mods declaring one rule are both named', () => page([decl({ orderChoices: [] }), decl({ id: 'other', name: 'Other', orderChoices: [] })]),
  { throws: /Settings and Other both declare the campaign rule "testPace"/ });
await expect('two mods with a choice on one order are both named', () => page([decl({ campaignRules: [], orderChoices: [ALWAYS] }),
  decl({ id: 'other', name: 'Other', campaignRules: [], orderChoices: [ALWAYS] })]),
  { throws: /Settings and Other both add a choice to the order "publicFacilities"/ });
await expect('a choice depending on a rule no mod declares is refused', () => page([decl({ campaignRules: [] })]),
  { throws: /depends on the campaign rule "testPace", which no mod switched on declares/ });
await expect('a choice depending on a value the rule does not have is refused', () => page([decl({ orderChoices: [{ ...CHOICE, onlyWhen: { rule: 'testPace', is: ['fast'] } }] })]),
  { throws: /being "fast", which is not one of that rule's choices/ });
await expect('a page of another shape is refused, never half-changed', () => buildBundle(PAGE.replace('"startPublicFacilityProgram"', '"startPublicFacilityProgram2"'), [decl()], { build: '1', bundle: PAGE_BUNDLE }),
  { throws: /not in the shape this loader knows.*\(the public buildings order: not found\)/ });
await expect('a rules list entry with a field this loader does not know is refused', () => buildBundle(PAGE.replace('summarizeWhenEnabled:!0', 'hidden:!0'), [decl()], { build: '1', bundle: PAGE_BUNDLE }),
  { throws: /not in the shape this loader knows.*\(the campaign rules list\)/ });
await expect('a page holding a map as one very long word builds without a long search', () => {
  const started = Date.now();
  buildBundle(`var sea="${'A'.repeat(150_000)}";${PAGE}`, [decl()], { build: '1', bundle: PAGE_BUNDLE });
  return Date.now() - started;
}, { check: ms => ms < 5000 });
await expect('a text key the game already has is refused', () => buildBundle(PAGE.replace('"menu.new":"New game"', '"menu.new":"New game","gpml.order.publicFacilities.pace":"x"'), [decl()], { build: '1', bundle: PAGE_BUNDLE }),
  { throws: /already has a text entry "gpml.order.publicFacilities.pace"/ });
await expect('a rule id the game names anywhere (a setting of its own) is refused', () => buildBundle(PAGE.replace('function QB(', 'var Ft={testPace:6};function QB('), [decl()], { build: '1', bundle: PAGE_BUNDLE }),
  { throws: /the game's code already uses the name "testPace"/ });
await expect('wording edits and options together: the wording applies, then the options', () => page([
  { id: 'w', version: '1', builds: ['1'], scripts: [], patches: [{ id: 'p', bundle: PAGE_BUNDLE, edits: [{ anchor: '"menu.new":"New', find: 'New game', replace: 'Start' }] }] }, decl()]),
{ check: r => run(r).ctx.o('menu.new') === 'Start' && run(r).ctx.o('settings.gameplay.testPace.name') === 'Building pace' });

// ---- The simulation's rules table ---------------------------------------------------------------------------------
await expect('the simulation holding the rule exactly passes', () => checkSimulationRules(WORKER(`,${ruleEntry(RULE)}`), [decl()]), { check: () => true });
await expect('the entry is written as the game writes its own', () => ruleEntry(RULE),
  { check: e => e === 'testPace:Object.freeze({type:"choice",values:Object.freeze(["original","standard","rapid"]),defaultValue:"standard",startOnly:!0})' });
await expect('a simulation without the rule is refused, naming the mod', () => checkSimulationRules(WORKER(), [decl()]),
  { throws: /Settings declares the campaign rule "testPace", which the game's simulation does not have/ });
await expect('a simulation with other values is refused', () => checkSimulationRules(WORKER(`,${ruleEntry({ ...RULE, default: 'original' })}`), [decl()]),
  { throws: /holds that rule with other choices or another default, or more than once: the mod that adds it to the simulation must write exactly testPace:/ });
await expect('a simulation defining the rule twice is refused (the second would win)', () => checkSimulationRules(WORKER(`,${ruleEntry(RULE)},${ruleEntry({ ...RULE, choices: ['a', 'b'], default: 'a' })}`), [decl()]),
  { throws: /or more than once/ });
await expect('a second definition written quoted and spaced is counted too', () => checkSimulationRules(WORKER(`,${ruleEntry(RULE)}, "${RULE.id}" :Object.freeze({})`), [decl()]),
  { throws: /or more than once/ });
await expect('a simulation without a rules table is refused', () => checkSimulationRules('var x=1;', [decl()]),
  { throws: /campaign rules table: not found/ });
await expect('no rules: nothing to check', () => checkSimulationRules('var x=1;', [decl({ campaignRules: [], orderChoices: [] })]), { check: () => true });
await expect('the simulation bundle name', () => SIMULATION_BUNDLE, { check: b => b === 'simulation-worker.bundle.js' });

if (failures) { console.log(`\n${failures} check(s) FAILED`); process.exit(1); }
console.log('\nall page option checks passed');
