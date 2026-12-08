// Checks for the mods read from Steam Workshop items (launcher/workshop.mjs): Steam's records (the signed-in account,
// appworkshop_940230.acf), which items count, the item layout, and the same mod in two places. Steam's records are
// written as fixtures in a temporary folder; the real registry and Steam folders are not read.
// Usage: node launcher/test-workshop.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseActiveUser, parseVdf, subscribedItems, workshopMods, findAllMods, programMods, workshopNote, itemLabel, MAX_ITEMS, MAX_ITEM_MODS } from './workshop.mjs';
import { untrusted, trustKey } from './core.mjs';
import { requirementProblem } from '../patcher/mods.mjs';
import { MAX_MOD_BYTES } from './install.mjs';

let failed = 0;
async function expect(name, fn, check) {
  let r;
  try { r = await fn(); } catch (e) { failed++; console.log(`FAIL ${name}: threw ${e.message}`); return; }
  if (check(r)) console.log(`ok   ${name}`);
  else { failed++; console.log(`FAIL ${name}: unexpected result ${JSON.stringify(r)?.slice(0, 300)}`); }
}
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

const ME = '10001', OTHER = '12345';
// An appworkshop_940230.acf as Steam writes it: `items` { <id>: { by, installed = true } }.
const acf = items => `"AppWorkshop"
{
\t"appid"\t\t"940230"
\t"SizeOnDisk"\t\t"1000"
\t"WorkshopItemsInstalled"
\t{
${Object.entries(items).filter(([, i]) => i.installed !== false).map(([id]) => `\t\t"${id}"\n\t\t{\n\t\t\t"size"\t\t"1000"\n\t\t\t"manifest"\t\t"1"\n\t\t}`).join('\n')}
\t}
\t"WorkshopItemDetails"
\t{
${Object.entries(items).map(([id, i]) => `\t\t"${id}"\n\t\t{\n\t\t\t"manifest"\t\t"1"\n${i.by ? `\t\t\t"subscribedby"\t\t"${i.by}"\n` : ''}\t\t}`).join('\n')}
\t}
}
`;
const write = (file, text) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };
const json = (file, o) => write(file, JSON.stringify(o, null, 2));
// A loader mod folder: a page-script mod (format 2), or with `patches` a code mod.
function mod(dir, id, { version = '1.0.0', patches = false, bad = false, requires = null } = {}) {
  if (bad) return json(join(dir, 'mod.json'), { id, name: id, version, description: 'd', builds: ['27215608'], unknownField: 1 });
  if (patches) {
    json(join(dir, 'patches', 'p.json'), { id: 'p', effect: 'e', bundle: 'simulation-worker.bundle.js', edits: [{ anchor: 'a', find: 'b', replace: 'c' }] });
    return json(join(dir, 'mod.json'), { id, name: id, version, description: 'd', builds: ['27215608'], patches: ['patches/p.json'] });
  }
  write(join(dir, 'page.js'), 'document.title = document.title;');
  return json(join(dir, 'mod.json'), { id, name: id, version, description: 'd', format: 2, builds: ['27215608'], scripts: ['page.js'], ...(requires ? { requires } : {}) });
}
// The game's own entry at an item's top (read by the game's mod menu, never by the loader).
const gameManifest = (item, id) => json(join(item, 'mod.json'), { id, version: '1', contentApi: 1, tier: 'presentation', name: id, description: 'x' });

const dir = mkdtempSync(join(tmpdir(), 'gpml-workshop-'));
try {
  // --- the account signed in to Steam (reg query output) ---
  await expect('account: Steam\'s ActiveUser is read from reg query', () => parseActiveUser('\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\\ActiveProcess\r\n    ActiveUser    REG_DWORD    0x2711\r\n\r\n'),
    r => r === ME);
  await expect('account: 0 (Steam not running, or nobody signed in), missing or garbled is none',
    () => [parseActiveUser('    ActiveUser    REG_DWORD    0x0'), parseActiveUser(''), parseActiveUser(null), parseActiveUser('    ActiveUser    REG_SZ    0x10'), parseActiveUser('    ActiveUser    REG_DWORD    0x1ffffffff')],
    r => r.every(x => x === null));

  // --- Steam's text format ---
  await expect('vdf: keys, values, blocks, comments, escapes', () => parseVdf('// c\n"A"\n{\n "k" "v \\"q\\" \\\\"\n "b" { "x" "1" } // tail\n}\n'),
    r => r.A.k === 'v "q" \\' && r.A.b.x === '1');
  await expect('vdf: a key such as __proto__ is a plain key; a key given twice keeps the first',
    () => parseVdf('"A" { "__proto__" { "x" "1" } "k" "1" "k" "2" }'),
    r => Object.getPrototypeOf(r) === null && Object.hasOwn(r.A, '__proto__') && r.A.__proto__.x === '1' && r.A.k === '1' && ({}).x === undefined);
  await expect('vdf: malformed text throws (unclosed quote or block, stray brace, key without value, nested too deep)',
    () => [() => parseVdf('"A" { "k" "v'), () => parseVdf('"A" { "k" "v"'), () => parseVdf('}'), () => parseVdf('"A" { "k" }'), () => parseVdf('"a" '.repeat(1) + '{ "b" '.repeat(40) + '}'.repeat(40))],
    r => r.every(f => throws(f, /./)));

  // --- which items count ---
  const libA = join(dir, 'libA', 'steamapps'), libB = join(dir, 'libB', 'steamapps'), libBad = join(dir, 'libBad', 'steamapps'), libNone = join(dir, 'libNone', 'steamapps');
  const content = lib => join(lib, 'workshop', 'content', '940230');
  write(join(libA, 'workshop', 'appworkshop_940230.acf'), acf({
    111: { by: ME }, 222: { by: OTHER }, 333: { by: ME, installed: false }, 444: {}, '12x': { by: ME }, 555: { by: ME },
  }));
  write(join(libB, 'workshop', 'appworkshop_940230.acf'), acf({ 999: { by: ME }, 111: { by: ME } }));
  write(join(libBad, 'workshop', 'appworkshop_940230.acf'), '"AppWorkshop" { "WorkshopItemDetails" { "777" { "subscribedby" "10001" ');
  await expect('items: only installed items this account subscribed to, ids digits only, each once, by id',
    () => subscribedItems({ account: ME, libraries: [libA, libB, libNone] }),
    r => r.items.map(i => i.item).join() === '111,555,999' && r.items[0].dir === join(content(libA), '111') && !r.problems.length);
  await expect('items: another account\'s subscriptions are not this account\'s', () => subscribedItems({ account: OTHER, libraries: [libA] }),
    r => r.items.map(i => i.item).join() === '222');
  await expect('items: a library whose record cannot be read is named; the others are still read',
    () => subscribedItems({ account: ME, libraries: [libBad, libB] }),
    r => r.items.map(i => i.item).join() === '111,999' && r.problems.length === 1 && r.problems[0].includes('appworkshop_940230.acf'));
  await expect('items: no account, or not an account id, reads nothing', () => [subscribedItems({ account: null, libraries: [libA] }), subscribedItems({ account: '1 or 1', libraries: [libA] })],
    r => r.every(x => !x.items.length));
  const libMany = join(dir, 'libMany', 'steamapps');
  write(join(libMany, 'workshop', 'appworkshop_940230.acf'), acf(Object.fromEntries(Array.from({ length: MAX_ITEMS + 5 }, (_, i) => [String(1000 + i), { by: ME }]))));
  await expect('items: at most MAX_ITEMS, and it says so', () => subscribedItems({ account: ME, libraries: [libMany] }),
    r => r.items.length === MAX_ITEMS && r.problems.some(p => /more than/.test(p)));
  await expect('items: past MAX_ITEMS, later libraries are not read, and it is said once', () => subscribedItems({ account: ME, libraries: [libMany, libA] }),
    r => r.items.length === MAX_ITEMS && r.problems.filter(p => /more than/.test(p)).length === 1 && !r.items.some(i => i.item === '111'));
  await expect('items: an item in two libraries keeps both places, in library order', () => subscribedItems({ account: ME, libraries: [libB, libA] }),
    r => r.items.find(i => i.item === '111')?.dirs.join('|') === [join(content(libB), '111'), join(content(libA), '111')].join('|'));

  // --- the item layout ---
  // 111: the brief's layout (a mod folder at the item's top, the game's own entry beside it)
  gameManifest(join(content(libA), '111'), 'example-page');
  mod(join(content(libA), '111', 'example-page'), 'example-page');
  write(join(content(libA), '111', 'thumbnail.jpg'), 'x');
  // 555: an item holding a ready-to-play package (a loader's exe and its mods folder): nothing at the item's top
  // level is a mod
  gameManifest(join(content(libA), '555'), 'example-code');
  write(join(content(libA), '555', 'GeoplaneticalModLoader.exe'), 'MZ');
  mod(join(content(libA), '555', 'mods', 'example-code'), 'example-code', { patches: true });
  // 999: a broken mod; 222: another account's (never read)
  mod(join(content(libB), '999', 'broken-one'), 'broken-one', { bad: true });
  mod(join(content(libA), '222', 'not-mine'), 'not-mine');
  const ws = workshopMods({ account: ME, libraries: [libA, libB] });
  await expect('layout: a mod folder at the item\'s top is a mod, marked with its item; the game\'s own entry is not read',
    () => ws, r => r.status === 'ok' && r.mods.map(m => `${m.id}@${m.workshop}`).join() === 'example-page@111' && r.mods[0].scripts.length === 1);
  await expect('layout: an item holding a loader package (exe, mods\\<mod>) lists nothing, so a loader run from it never sees its mods twice',
    () => ws, r => !r.mods.some(m => m.id === 'example-code') && !r.broken.some(b => b.workshop === '555'));
  await expect('layout: a broken mod is listed as broken, named by its item and folder', () => ws,
    r => r.broken.length === 1 && r.broken[0].folder === `${itemLabel('999')}\\broken-one` && r.broken[0].workshop === '999' && r.broken[0].id === 'broken-one' && /unknown field/.test(r.broken[0].error));
  await expect('layout: another account\'s item is never read', () => ws, r => ![...r.mods, ...r.broken].some(x => x.workshop === '222'));
  await expect('layout: an item listed but not installed yet (no folder) is passed over', () => workshopMods({ account: ME, libraries: [libB] }),
    r => r.status === 'ok' && r.items === 1 && r.broken.length === 1);
  await expect('layout: an item whose first library lost its folder (a library move) is read from the next', () => workshopMods({ account: ME, libraries: [libB, libA] }),
    r => r.mods.some(m => m.id === 'example-page' && m.workshop === '111' && m.dir.startsWith(content(libA))));
  await expect('layout: the account read is passed on', () => [ws.account, workshopMods({ account: null }).account], r => r[0] === ME && r[1] === null);
  await expect('layout: no account: nothing is read, and it says so', () => workshopMods({ account: null, libraries: [libA] }),
    r => r.status === 'no-account' && !r.mods.length && !r.broken.length);
  // An item folder that is a link (Steam installs plain folders) is refused, not followed.
  const libLink = join(dir, 'libLink', 'steamapps'), elsewhere = join(dir, 'elsewhere');
  mod(join(elsewhere, 'sneaky'), 'sneaky');
  write(join(libLink, 'workshop', 'appworkshop_940230.acf'), acf({ 123: { by: ME } }));
  mkdirSync(content(libLink), { recursive: true });
  let linked = true;
  try { symlinkSync(elsewhere, join(content(libLink), '123'), 'junction'); } catch { linked = false; }
  if (linked) {
    await expect('layout: an item folder that is a link is refused, not followed', () => workshopMods({ account: ME, libraries: [libLink] }),
      r => !r.mods.length && r.broken.length === 1 && /link/.test(r.broken[0].error));
  } else console.log('skip layout: an item folder that is a link (could not make a junction here)');
  // A link anywhere inside a mod folder, or a mod folder over the limits of an added mod: the item is not read.
  const libUnsafe = join(dir, 'libUnsafe', 'steamapps');
  write(join(libUnsafe, 'workshop', 'appworkshop_940230.acf'), acf({ 61: { by: ME }, 62: { by: ME } }));
  mod(join(content(libUnsafe), '61', 'fine'), 'fine-one');
  mod(join(content(libUnsafe), '61', 'linked'), 'linked-one');
  let inner = true;
  try { symlinkSync(elsewhere, join(content(libUnsafe), '61', 'linked', 'more'), 'junction'); } catch { inner = false; }
  mod(join(content(libUnsafe), '62', 'huge'), 'huge-one');
  write(join(content(libUnsafe), '62', 'huge', 'big.bin'), Buffer.alloc(MAX_MOD_BYTES + 1));
  const unsafe = workshopMods({ account: ME, libraries: [libUnsafe] });
  if (inner) {
    await expect('layout: a link inside a mod folder: nothing in that item is read; the folder says why', () => unsafe,
      r => !r.mods.some(m => m.workshop === '61') && r.broken.some(b => b.workshop === '61' && b.sub === 'linked' && /holds a link \(more\)/.test(b.error) && /nothing in this Workshop item is read/.test(b.error)));
  } else console.log('skip layout: a link inside a mod folder (could not make a junction here)');
  await expect('layout: a mod folder larger than an added mod may be: not read', () => unsafe,
    r => !r.mods.some(m => m.workshop === '62') && r.broken.some(b => b.workshop === '62' && b.sub === 'huge' && /larger than 32 MB/.test(b.error)));
  const libCrowd = join(dir, 'libCrowd', 'steamapps');
  write(join(libCrowd, 'workshop', 'appworkshop_940230.acf'), acf({ 63: { by: ME } }));
  for (let k = 0; k <= MAX_ITEM_MODS; k++) mod(join(content(libCrowd), '63', `m${k}`), `crowd-${k}`);
  await expect('layout: an item with more than MAX_ITEM_MODS mods is not read', () => workshopMods({ account: ME, libraries: [libCrowd] }),
    r => !r.mods.length && r.broken.length === 1 && /more than 50 mods/.test(r.broken[0].error));
  await expect('log: the Workshop mods are named with their version and item', () => workshopNote(findAllMods(join(dir, 'none'), { workshop: () => workshopMods({ account: ME, libraries: [libA] }) })),
    r => r.endsWith('1 mod(s) in them: example-page 1.0.0 from item 111'));

  // --- the mods folder and the Workshop together ---
  const own = join(dir, 'mods');
  mod(join(own, 'alpha'), 'alpha');
  mod(join(own, 'old'), 'example-page', { version: '0.3.0' });
  const both = findAllMods(own, { workshop: () => workshopMods({ account: ME, libraries: [libA, libB] }) });
  await expect('together: the same mod in the mods folder and an item: neither plays; each says what to remove', () => both,
    r => r.mods.map(m => m.id).join() === 'alpha'
      && r.broken.some(b => b.folder === 'old' && /also in Steam Workshop item 111/.test(b.error) && /delete mods\\old/.test(b.error))
      && r.broken.some(b => b.folder === `${itemLabel('111')}\\example-page` && /also in the mods folder \(mods\\old\)/.test(b.error) && /unsubscribe/.test(b.error)));
  await expect('together: Steam\'s status is passed on', () => both, r => r.workshop.status === 'ok' && r.workshop.items === 3);
  // The same mod in two items.
  const libTwo = join(dir, 'libTwo', 'steamapps');
  write(join(libTwo, 'workshop', 'appworkshop_940230.acf'), acf({ 41: { by: ME }, 42: { by: ME } }));
  mod(join(content(libTwo), '41', 'x'), 'twice'); mod(join(content(libTwo), '42', 'y'), 'twice', { version: '2.0.0' });
  await expect('together: the same mod in two items: neither plays; unsubscribe from one',
    () => findAllMods(join(dir, 'no-mods-folder'), { workshop: () => workshopMods({ account: ME, libraries: [libTwo] }) }),
    r => !r.mods.length && r.broken.length === 2 && r.broken.every(b => /unsubscribe from all but one/.test(b.error) && !/delete/.test(b.error)));
  // A broken copy in the mods folder still holds the id: the Workshop copy does not play in its place.
  const own2 = join(dir, 'mods2');
  mod(join(own2, 'old-copy'), 'example-page', { bad: true });
  await expect('together: a broken copy in the mods folder: the Workshop copy does not play in its place',
    () => findAllMods(own2, { workshop: () => workshopMods({ account: ME, libraries: [libA] }) }),
    r => !r.mods.length && r.broken.some(b => b.folder === 'old-copy' && /unknown field/.test(b.error)) && r.broken.some(b => b.workshop === '111' && /delete mods\\old-copy/.test(b.error)));
  await expect('together: when Steam\'s records cannot be read at all, the mods folder still plays', () => findAllMods(own, { workshop: () => { throw new Error('no Steam'); } }),
    r => r.mods.map(m => m.id).join() === 'alpha,example-page' && r.workshop.status === 'unreadable' && r.workshop.problems[0] === 'no Steam');
  await expect('together: no account: the mods folder plays alone', () => findAllMods(own, { workshop: () => workshopMods({ account: null, libraries: [libA] }) }),
    r => r.mods.length === 2 && r.workshop.status === 'no-account');
  const own3 = join(dir, 'mods3');
  mod(join(own3, 'z'), 'zulu'); mod(join(own3, 'a'), 'alpha'); mod(join(own3, 'n'), 'needs-w', { requires: ['example-page'] });
  const mixed = findAllMods(own3, { workshop: () => workshopMods({ account: ME, libraries: [libA, libB] }) });
  await expect('together: sorted by id, whichever place', () => mixed,
    r => r.mods.map(m => m.id).join() === 'alpha,example-page,needs-w,zulu' && r.mods.find(m => m.id === 'example-page').workshop === '111');

  // --- programs, trust, what is logged ---
  await expect('programs: given the mods folder as it is, the copy also in an item included; that id is a conflict', () => programMods(both),
    r => r.mods.map(m => m.id).join() === 'alpha,example-page' && !r.mods.some(m => m.workshop) && r.conflicts.join() === 'example-page');
  await expect('programs: no Workshop mod; a mod there that requires one is told why', () => programMods(mixed),
    r => r.mods.map(m => m.id).join() === 'alpha,needs-w,zulu' && !r.conflicts.length
      && /needs the mod "example-page", which is installed but cannot load: it is from your Steam Workshop subscriptions, and programs read only/.test(
        requirementProblem(r.mods.filter(m => m.id === 'needs-w'), r.mods, r.broken)));
  await expect('programs: the play itself still has the Workshop mod for that requirement', () => requirementProblem(mixed.mods.filter(m => m.id !== 'zulu'), mixed.mods, mixed.broken),
    r => r === null);
  // A Workshop mod that changes the simulation is asked like any other (subscribing is not yet taken as the choice).
  const libCode = join(dir, 'libCode', 'steamapps');
  write(join(libCode, 'workshop', 'appworkshop_940230.acf'), acf({ 77: { by: ME } }));
  mod(join(content(libCode), '77', 'code'), 'code-mod', { patches: true });
  const code = workshopMods({ account: ME, libraries: [libCode] }).mods;
  await expect('trust: a Workshop code mod is asked like any other, by id and the same key', () => code,
    r => r.length === 1 && untrusted({ trusted: {} }, r).length === 1 && !untrusted({ trusted: { 'code-mod': trustKey(r[0]) } }, r).length);
  await expect('log: what was read, in one line', () => [workshopNote(both), workshopNote(findAllMods(own, { workshop: () => workshopMods({ account: null }) })),
    workshopNote(findAllMods(own, { workshop: () => { throw new Error('x'); } }))],
  r => /3 subscribed item\(s\) read, 0 mod\(s\) in them, 2 that cannot load/.test(r[0]) && /nobody is signed in/.test(r[1]) && /could not be read \(x\)/.test(r[2]));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} workshop check(s) FAILED` : 'all workshop checks passed');
process.exit(failed ? 1 : 0);
