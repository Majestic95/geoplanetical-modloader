// Campaign rules and order choices that mods declare (mod format 4, docs/mod-format.md#campaign-rules-and-order-choices).
//
// app.bundle.js runs beside the game's functions for saves, so a mod never adds code there: it declares data in its
// mod.json, and the loader writes the code, from that data, into the game's page after every mod's own edits:
// - a campaign rule joins the page's rules table and the list the setup and settings screens draw their rows from, and
//   its name, description and choice names join the game's English and French text tables (other languages show the
//   English). The simulation must already know the rule, through a patch of the same or another mod: the worker
//   refuses an unknown rule when a campaign starts, so the loader checks the patched simulation before the game starts
//   (checkSimulationRules) and refuses the mods otherwise.
// - an order choice adds one control to an order panel on the loader's list (ORDERS). Its default sends nothing, so the
//   order is the game's own; another choice travels inside the game's own command (its last argument) and in the quote
//   request, so every copy of the simulation applies it with the order and the price shown is the one asked for it.
//
// Code holds only ids and values (each matched against a strict pattern, written with JSON.stringify); a mod's text goes
// only into the text tables, as literals that pass the wording rule (patcher/page-text.mjs) and hold no braces or
// control characters, and reaches the page through the game's own text lookup. Each place in the game's code is found
// by its shape and must occur exactly once; otherwise the mods are refused, never half-applied.
import { wordingProblem } from './page-text.mjs';

export const SIMULATION_BUNDLE = 'simulation-worker.bundle.js';

// A rule id is the game's own kind of name (camelCase letters and digits); start it with a prefix of your mod's own.
const RULE_ID = /^[a-z][A-Za-z0-9]{2,47}$/;
const VALUE = /^[a-z][A-Za-z0-9_-]{0,31}$/;
const OPTION = /^[a-z][A-Za-z0-9]{1,31}$/;
const MAX_RULES = 8, MAX_CHOICES = 8;
const MAX_TEXT = { name: 80, description: 600, choice: 40 };
const LANGUAGES = ['en', 'fr'];
const RULE_KEYS = ['id', 'choices', 'default', 'fixedAtStart', 'name', 'description', 'choiceNames'];
const CHOICE_KEYS = ['order', 'option', 'choices', 'default', 'name', 'choiceNames'];

// The orders a mod may add a choice to, with the option names the game's own quote request or the simulation's view
// already reads (a mod's option may not be one of them). One choice per order: it fills the order's one extra argument.
export const ORDERS = Object.freeze({
  // Public buildings (education, health, ...): quote options read by the simulation's planner view, and `time`, read
  // by its view host.
  publicFacilities: Object.freeze({ reserved: ['quoteOnly', 'facilityId', 'units', 'provinceKeys', 'countryKey', 'time'] }),
});

const fail = (where, what) => { throw new Error(`${where}: ${what}`); };
// A name that is also a member of every object (`constructor`, `toString`), or `prototype`, is refused as a rule id,
// value or option: such keys break the objects the game and multiplayer launchers build from them.
const inherited = v => v in Object.prototype || v === 'prototype';
const isObject = v => v && typeof v === 'object' && !Array.isArray(v);

function exactKeys(v, required, optional, where) {
  if (!isObject(v)) fail(where, 'expected an object');
  for (const k of Object.keys(v)) if (!required.includes(k) && !optional.includes(k)) fail(where, `unknown field "${k}"`);
  for (const k of required) if (!(k in v)) fail(where, `missing field "${k}"`);
}

// Text a player reads: the wording rule's limits, and no braces (the game's own message syntax) or control,
// line-break, invisible or direction characters.
function oneText(v, max, where) {
  if (typeof v !== 'string' || !v.trim()) fail(where, 'must be non-empty text');
  if (v.length > max) fail(where, `longer than ${max} characters`);
  if (/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/.test(v)) fail(where, 'may not contain a control, invisible or direction character, or a line break');
  if (/[{}]/.test(v)) fail(where, 'may not contain "{" or "}"');
  const problem = wordingProblem(v);
  if (problem) fail(where, `may not contain ${problem}`);
}

function texts(v, max, where) {
  exactKeys(v, LANGUAGES, [], where);
  for (const l of LANGUAGES) oneText(v[l], max, `${where}.${l}`);
}

function choiceList(d, where) {
  const { choices } = d;
  if (!Array.isArray(choices) || choices.length < 2 || choices.length > MAX_CHOICES) fail(`${where} choices`, `must list 2 to ${MAX_CHOICES} values`);
  for (const c of choices) {
    if (typeof c !== 'string' || !VALUE.test(c)) fail(`${where} choices`, `${JSON.stringify(c)} must match ${VALUE}`);
    if (inherited(c)) fail(`${where} choices`, `"${c}" is a name every object has`);
  }
  if (new Set(choices).size !== choices.length) fail(`${where} choices`, 'lists a value twice');
  if (!choices.includes(d.default)) fail(`${where} default`, `${JSON.stringify(d.default)} is not one of the choices`);
  exactKeys(d.choiceNames, choices, [], `${where} choiceNames`);
  for (const c of choices) texts(d.choiceNames[c], MAX_TEXT.choice, `${where} choiceNames.${c}`);
}

// mod.json's campaignRules, checked; `file` names mod.json in messages.
export function readCampaignRules(list, file) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_RULES) fail(file, `campaignRules must list 1 to ${MAX_RULES} rules`);
  const ids = new Set();
  list.forEach((r, k) => {
    const where = `${file} campaignRules[${k}]`;
    exactKeys(r, RULE_KEYS, [], where);
    if (typeof r.id !== 'string' || !RULE_ID.test(r.id)) fail(`${where} id`, `${JSON.stringify(r.id)} must match ${RULE_ID}`);
    if (inherited(r.id)) fail(`${where} id`, `"${r.id}" is a name every object has`);
    if (ids.has(r.id)) fail(where, `the rule "${r.id}" is declared twice`);
    ids.add(r.id);
    if (r.fixedAtStart !== true) fail(`${where} fixedAtStart`, 'must be true: a rule is chosen before a campaign starts and then fixed');
    choiceList(r, where);
    // (a choice's text key is settings.gameplay.<id>.<value>, beside the rule's own .name and .desc)
    for (const c of ['name', 'desc']) if (r.choices.includes(c)) fail(`${where} choices`, `"${c}" is a name the rule's own text uses`);
    texts(r.name, MAX_TEXT.name, `${where} name`);
    texts(r.description, MAX_TEXT.description, `${where} description`);
  });
  return list;
}

// mod.json's orderChoices, checked.
export function readOrderChoices(list, file) {
  if (!Array.isArray(list) || !list.length) fail(file, 'orderChoices must be a non-empty list');
  const orders = new Set();
  list.forEach((c, k) => {
    const where = `${file} orderChoices[${k}]`;
    exactKeys(c, CHOICE_KEYS, ['onlyWhen'], where);
    if (typeof c.order !== 'string' || !Object.hasOwn(ORDERS, c.order)) {
      fail(`${where} order`, `${JSON.stringify(c.order)} is not an order a mod can add a choice to (${Object.keys(ORDERS).join(', ')})`);
    }
    if (orders.has(c.order)) fail(where, `a second choice on the order "${c.order}" (an order takes one)`);
    orders.add(c.order);
    if (typeof c.option !== 'string' || !OPTION.test(c.option)) fail(`${where} option`, `${JSON.stringify(c.option)} must match ${OPTION}`);
    if (ORDERS[c.order].reserved.includes(c.option) || inherited(c.option)) {
      fail(`${where} option`, `"${c.option}" is a name the game itself uses`);
    }
    choiceList(c, where);
    texts(c.name, MAX_TEXT.name, `${where} name`);
    if ('onlyWhen' in c) {
      const w = `${where} onlyWhen`;
      exactKeys(c.onlyWhen, ['rule', 'is'], [], w);
      if (typeof c.onlyWhen.rule !== 'string' || !RULE_ID.test(c.onlyWhen.rule)) fail(`${w} rule`, `must be a campaign rule id`);
      const is = c.onlyWhen.is;
      if (!Array.isArray(is) || !is.length || !is.every(v => typeof v === 'string' && VALUE.test(v)) || new Set(is).size !== is.length) {
        fail(`${w} is`, 'must be a non-empty list of different values of that rule');
      }
    }
  });
  return list;
}

export const declaresPageOptions = m => !!(m.campaignRules?.length || m.orderChoices?.length);

// The rules and choices of `mods` (in load order), checked against each other: one rule per id, one choice per order,
// and a choice that depends on a rule depends on one these mods declare, with values it has.
function collect(mods) {
  const rules = new Map(), choices = new Map();
  for (const m of mods) {
    for (const r of m.campaignRules || []) {
      const other = rules.get(r.id);
      if (other) throw new Error(`${other.mod.name} and ${m.name} both declare the campaign rule "${r.id}": switch one of them off`);
      rules.set(r.id, { mod: m, rule: r });
    }
    for (const c of m.orderChoices || []) {
      const other = choices.get(c.order);
      if (other) throw new Error(`${other.mod.name} and ${m.name} both add a choice to the order "${c.order}": switch one of them off`);
      choices.set(c.order, { mod: m, choice: c });
    }
  }
  for (const { mod, choice } of choices.values()) {
    const w = choice.onlyWhen;
    if (!w) continue;
    const r = rules.get(w.rule);
    if (!r) throw new Error(`${mod.name}: its choice on "${choice.order}" depends on the campaign rule "${w.rule}", which no mod switched on declares`);
    const bad = w.is.find(v => !r.rule.choices.includes(v));
    if (bad) throw new Error(`${mod.name}: its choice on "${choice.order}" depends on "${w.rule}" being "${bad}", which is not one of that rule's choices`);
  }
  return { rules, choices };
}

const js = v => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The rules table entry the page and the simulation both hold for `r`, written as the game writes its own.
export const ruleEntry = r => `${r.id}:Object.freeze({type:"choice",values:Object.freeze(${js(r.choices)}),` +
  `defaultValue:${js(r.default)},startOnly:!0})`;

const SHAPE = 'this game version\'s code is not in the shape this loader knows, so the campaign rules and order choices cannot be added';

// The one match of `re` (global) in `text`, or a refusal naming `what`.
function once(text, re, what) {
  const all = [...text.matchAll(re)];
  if (all.length !== 1) throw new Error(`${SHAPE} (${what}: ${all.length ? 'found more than once' : 'not found'})`);
  return all[0];
}

// The rules table in `text` (page or simulation): { name, at (just inside its closing brace), body }.
function rulesTable(text) {
  const head = once(text, /(?<![\w$.])([\w$]+)=Object\.freeze\(\{aiNuclearFirstUse:Object\.freeze\(\{type:"boolean"/g, 'the campaign rules table');
  const tail = once(text, new RegExp(`\\}\\)\\}\\),[\\w$]+=Object\\.freeze\\(Object\\.keys\\(${escapeRe(head[1])}\\)\\)`, 'g'), 'the end of the campaign rules table');
  if (tail.index < head.index || tail.index - head.index > 20000) throw new Error(`${SHAPE} (the campaign rules table)`);
  return { name: head[1], at: tail.index + 2, body: text.slice(head.index, tail.index + 4) };
}

// (a key of the rules table, however it is written: bare or quoted, with or without spaces)
const keyRe = (id, flags) => new RegExp(`[{,]\\s*(["']?)${escapeRe(id)}\\1\\s*:`, flags);
const has = (body, id) => keyRe(id).test(body);

// Throws unless the simulation's code `text` (as the mods left it) holds each declared rule exactly as the page will.
export function checkSimulationRules(text, mods) {
  const { rules } = collect(mods);
  if (!rules.size) return;
  const { body } = rulesTable(text);
  for (const { mod, rule } of rules.values()) {
    const entry = ruleEntry(rule);
    const found = body.split(entry).length - 1;
    const exact = new RegExp(`[{,]${escapeRe(entry)}[,}]`).test(body);
    // (a second definition of the same key would win in the simulation, whatever the first says)
    const definitions = (body.match(keyRe(rule.id, 'g')) || []).length;
    if (found !== 1 || !exact || definitions !== 1) {
      throw new Error(has(body, rule.id)
        ? `${mod.name} declares the campaign rule "${rule.id}", but the game's simulation, as the mods change it, holds that rule with other choices or another default, or more than once: the mod that adds it to the simulation must write exactly ${entry}, once`
        : `${mod.name} declares the campaign rule "${rule.id}", which the game's simulation does not have: switch on the mod that adds it to the simulation (such a mod plays only in the frozen game), or switch ${mod.name} off`);
    }
  }
}

// Inserts `add` into `text` at `at`.
const insert = (text, at, add) => text.slice(0, at) + add + text.slice(at);

const textKeys = {
  rule: (r) => ({ name: `settings.gameplay.${r.id}.name`, desc: `settings.gameplay.${r.id}.desc`, choice: v => `settings.gameplay.${r.id}.${v}` }),
  choice: (c) => ({ name: `gpml.order.${c.order}.${c.option}`, choice: v => `gpml.order.${c.order}.${c.option}.${v}` }),
};

// The page's text entries for every rule and choice: { en: [[key, text]], fr: [...] }.
function textEntries(rules, choices) {
  const out = { en: [], fr: [] };
  const add = (key, t) => { for (const l of LANGUAGES) out[l].push([key, t[l]]); };
  for (const { rule } of rules.values()) {
    const k = textKeys.rule(rule);
    add(k.name, rule.name);
    add(k.desc, rule.description);
    for (const v of rule.choices) add(k.choice(v), rule.choiceNames[v]);
  }
  for (const { choice } of choices.values()) {
    const k = textKeys.choice(choice);
    add(k.name, choice.name);
    for (const v of choice.choices) add(k.choice(v), choice.choiceNames[v]);
  }
  return out;
}

function addRules(text, rules) {
  if (!rules.size) return text;
  const table = rulesTable(text);
  for (const { rule } of rules.values()) {
    if (has(table.body, rule.id)) throw new Error(`the game already has a campaign rule "${rule.id}": the mod declaring it needs a new id`);
    // The page keeps the player's choice under the rule's id among its own settings (autosave, scale, ...): an id the
    // game's code names anywhere could overwrite one of them, so it is refused.
    if (new RegExp(`(?<![\\w$])${escapeRe(rule.id)}(?![\\w$])`).test(text)) {
      throw new Error(`the game's code already uses the name "${rule.id}": a campaign rule needs an id of its own (start it with your mod's own prefix)`);
    }
  }
  text = insert(text, table.at, [...rules.values()].map(({ rule }) => `,${ruleEntry(rule)}`).join(''));
  // The display list: Object.freeze([Object.freeze({ruleId:"...",stem:"..."}),...]), read strictly up to its end. In
  // game 1.2.7 a yes/no rule may also carry summarizeWhenEnabled (named under the setup screen's settings title while
  // it is on). A mod's rule never does: its value is always a name, which would read as on.
  const head = once(text, /(?<![\w$.])[\w$]+=Object\.freeze\(\[(?=Object\.freeze\(\{ruleId:")/g, 'the campaign rules list');
  const entry = /Object\.freeze\(\{ruleId:"([A-Za-z0-9]+)",stem:"([A-Za-z0-9]+)"(?:,summarizeWhenEnabled:!0)?\}\)/y;
  const stems = new Set();
  let at = head.index + head[0].length;
  for (;;) {
    entry.lastIndex = at;
    const m = entry.exec(text);
    if (!m) throw new Error(`${SHAPE} (the campaign rules list)`);
    stems.add(m[2]);
    at = entry.lastIndex;
    if (text.startsWith('])', at)) break;
    if (text[at] !== ',') throw new Error(`${SHAPE} (the campaign rules list)`);
    at++;
  }
  for (const { rule } of rules.values()) if (stems.has(rule.id)) throw new Error(`the game's rules list already names "${rule.id}"`);
  return insert(text, at, [...rules.values()].map(({ rule }) => `,Object.freeze({ruleId:${js(rule.id)},stem:${js(rule.id)}})`).join(''));
}

function addTexts(text, rules, choices) {
  const entries = textEntries(rules, choices);
  if (!entries.en.length) return text;
  if (new Set(entries.en.map(([k]) => k)).size !== entries.en.length) throw new Error('two of the mods\' texts would use the same entry');
  for (const [key] of entries.en) {
    if (text.includes(`${js(key)}:`)) throw new Error(`the game already has a text entry "${key}": the mod declaring it needs a new id`);
  }
  const pair = once(text, /(?<![\w$.])[\w$]+=\{fr:([\w$]+),en:([\w$]+)\}/g, 'the wording tables');
  for (const [lang, name] of [['fr', pair[1]], ['en', pair[2]]]) {
    const table = once(text, new RegExp(`(?<![\\w$.])${escapeRe(name)}=\\{(?=")`, 'g'), `the ${lang === 'en' ? 'English' : 'French'} wording table`);
    text = insert(text, table.index + table[0].length, entries[lang].map(([k, t]) => `${js(k)}:${js(t)},`).join(''));
  }
  return text;
}

// The public buildings order panel. Names are the game's minified ones, read from the code around each place.
function addPublicFacilitiesChoice(text, choice) {
  // (a pattern that starts with a name needs the (?<!...) before it: the page holds a map as one word of over a million
  // characters, and without it the search tries again from each of them)
  const quote = once(text, /(?<![\w$.])([\w$]+)\(([\w$]+),([\w$]+)\.PUBLIC_FACILITY_PLANNER,\{quoteOnly:!0,facilityId:([\w$]+)\.facilityId,units:\4\.units,/g, 'the public buildings quote');
  const [, query, , views, state] = quote;
  const launch = once(text, /\$\{([\w$]+)\(([\w$]+)\.busy\?"loading\.status":"facilities\.launch"\)\}<\/button>`\),\2\.busy&&([\w$]+)\.querySelectorAll\("button,input"\)/g, 'the public buildings order button');
  const [, say, panelState, panel] = launch;
  const k = textKeys.choice(choice);
  const d = {
    option: choice.option, choices: choice.choices, default: choice.default, onlyWhen: choice.onlyWhen ?? null,
    name: k.name, labels: Object.fromEntries(choice.choices.map(v => [v, k.choice(v)])),
  };
  const D = `this.__gpmlPfpDeclared`;
  // Methods on the panel's prototype, beside the game's own: the value to send (null for the default, or when the
  // choice is hidden), the quote options, the order's extra argument (the value the shown quote was asked with), the
  // control's row and its mounting with the game's segment component, and the campaign's rules (read once per panel).
  // (every local name starts with __gpml, so none can hide one of the game's minified names captured above)
  const methods =
    `__gpmlPfpDeclared:Object.freeze(${js(d)}),` +
    `__gpmlPfpShown(__gpmlS){let __gpmlW=${D}.onlyWhen;return!__gpmlW||__gpmlW.is.includes(__gpmlS?.__gpmlRules?.[__gpmlW.rule])},` +
    `__gpmlPfpValue(__gpmlS){let __gpmlV=__gpmlS?.__gpmlChoice;return this.__gpmlPfpShown(__gpmlS)&&typeof __gpmlV=="string"&&__gpmlV!==${D}.default&&${D}.choices.includes(__gpmlV)?__gpmlV:null},` +
    `__gpmlPfpQuote(__gpmlS){let __gpmlV=this.__gpmlPfpValue(__gpmlS);__gpmlS.__gpmlQuoted=__gpmlV;return __gpmlV==null?{}:{[${D}.option]:__gpmlV}},` +
    `__gpmlPfpArgs(__gpmlS){let __gpmlV=__gpmlS?.__gpmlQuoted;return this.__gpmlPfpShown(__gpmlS)&&typeof __gpmlV=="string"&&__gpmlV!==${D}.default&&${D}.choices.includes(__gpmlV)?[__gpmlV]:[]},` +
    `__gpmlPfpRow(__gpmlS){if(!this.__gpmlPfpShown(__gpmlS))return"";let __gpmlN=String(${say}(${D}.name)).replace(/[&<>"]/g,__gpmlC=>"&#"+__gpmlC.charCodeAt(0)+";");` +
    'return`<div class="rr-subhead">${__gpmlN}</div><div class="pf-gpml-choice" data-gpml-choice></div>`},' +
    `__gpmlPfpMount(__gpmlA,__gpmlS){let __gpmlE=__gpmlA?.querySelector("[data-gpml-choice]");__gpmlE&&this._mountSegment(__gpmlE,${D}.choices.map(__gpmlV=>({value:__gpmlV,label:${say}(${D}.labels[__gpmlV])})),` +
    `this.__gpmlPfpValue(__gpmlS)??${D}.default,__gpmlV=>{__gpmlS.__gpmlChoice=__gpmlV===${D}.default?null:__gpmlV,this._pfpRefresh(!1)})},` +
    // The campaign's rules, kept once read: a later read that fails never hides a control already shown.
    `async __gpmlPfpRules(__gpmlS,__gpmlA){if(__gpmlS.__gpmlRules!=null)return;if(!${D}.onlyWhen){__gpmlS.__gpmlRules={};return}` +
    `try{let __gpmlX=await ${query}(__gpmlA,${views}.GAMEPLAY_RULES);__gpmlS.__gpmlRules??=__gpmlX?.rules&&typeof __gpmlX.rules=="object"?{...__gpmlX.rules}:null}catch{}},`;

  const proto = once(text, /Object\.assign\([\w$]+\.prototype,\{(?=mountPublicFacilityDoor\()/g, 'the public buildings panel');
  // Each edit below is found again after the one before (offsets move); applied from the last place in the file to the
  // first would work too, but finding each anew keeps every edit checked on the text it changes.
  text = insert(text, proto.index + proto[0].length, methods);
  // The campaign's rules, read with the planner's own view before its first quote, once per opened panel.
  const view = once(text, new RegExp(`if\\(([\\w$]+)\\)\\{let [\\w$]+=await ${escapeRe(query)}\\(([\\w$]+),${escapeRe(views)}\\.PUBLIC_FACILITY_PLANNER,\\{\\}\\);`, 'g'), 'the public buildings view');
  text = insert(text, view.index + `if(${view[1]}){`.length, `await this.__gpmlPfpRules(${state},${view[2]});`);
  // The quote: the mod's option first, so the game's own options always win.
  const q = once(text, /PUBLIC_FACILITY_PLANNER,\{(?=quoteOnly:!0,facilityId:)/g, 'the public buildings quote');
  text = insert(text, q.index + q[0].length, `...this.__gpmlPfpQuote(${state}),`);
  // The order: the extra argument after the game's four.
  const order = once(text, /"startPublicFacilityProgram",\[([\w$]+)\.facilityId,\1\.units,\[\.\.\.\1\.selected\],\1\.quote\.orderKey(?=\])/g, 'the public buildings order');
  text = insert(text, order.index + order[0].length, `,...this.__gpmlPfpArgs(${order[1]})`);
  // The launched order's signature: a new choice is a new order.
  const sig = once(text, /(?<![\w$.])[\w$]+=([\w$]+)=>\[\1\.facilityId,\1\.units,\1\.scope,\[\.\.\.\1\.selected\]\.sort\(\)\.join\(","\)(?=\]\.join\("\|"\))/g, 'the public buildings order signature');
  text = insert(text, sig.index + sig[0].length, `,${sig[1]}.__gpmlChoice||""`);
  // The control: its row above the price, mounted right after the panel is drawn (before the game disables its
  // buttons while an order is sent, so the control is disabled with them).
  const row = once(text, new RegExp(`(?=<div class="sh-well ir-quote" aria-busy="\\$\\{!!${escapeRe(panelState)}\\.loading\\}">)`, 'g'), 'the public buildings price');
  text = insert(text, row.index, `\${this.__gpmlPfpRow(${panelState})}`);
  const mount = once(text, /"facilities\.launch"\)\}<\/button>`\),(?=[\w$]+\.busy&&[\w$]+\.querySelectorAll\("button,input"\))/g, 'the public buildings order button');
  text = insert(text, mount.index + mount[0].length, `this.__gpmlPfpMount(${panel},${panelState}),`);
  return text;
}

const ADD_CHOICE = { publicFacilities: addPublicFacilitiesChoice };

// The page's code `text` (app.bundle.js after every mod's own edits) with the declarations of `mods` added. Returns
// `text` itself when no mod declares any. Throws a message for the player when a declaration cannot be added.
export function addPageOptions(text, mods) {
  const { rules, choices } = collect(mods);
  if (!rules.size && !choices.size) return text;
  text = addRules(text, rules);
  for (const { choice } of choices.values()) text = ADD_CHOICE[choice.order](text, choice);
  return addTexts(text, rules, choices);
}
