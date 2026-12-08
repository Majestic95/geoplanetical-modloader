// Mods in the Steam Workshop items the player's own Steam account is subscribed to (docs/mod-format.md#mods-in-steam-workshop-items).
// Each direct sub-folder of such an item that holds a mod.json is a mod, read exactly like a folder in the loader's
// `mods` folder (patcher/mods.mjs scanMods); the item's own top-level mod.json (the game's mod menu entry) is not read.
//
// Which items: only Steam's own records are read, as patcher/game.mjs does for the game (no folder is searched, no Steam
// code is loaded): the account signed in to Steam now (the registry's ActiveUser), and each Steam library's
// steamapps\workshop\appworkshop_940230.acf, which lists the items installed there and the account that subscribed to
// each. An item another account on this PC subscribed to is not read, nor is anything when nobody is signed in.
//
// Steam owns the item folders: nothing here writes, moves or deletes inside them.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, lstatSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { APP_ID, steamLibraries } from '../patcher/game.mjs';
import { scanMods } from '../patcher/mods.mjs';
import { MAX_FILES, MAX_MOD_BYTES } from './install.mjs';
import { plain } from './core.mjs';

// Steam's records are trusted for what they are (Steam writes them), but read defensively: a file larger than this is
// not Steam's, ids are digits, and no more items than this are read.
const MAX_ACF = 8 * 1024 * 1024;
const MAX_DEPTH = 16;
export const MAX_ITEMS = 1000;
// At most this many mod folders in one item (as many as one install may add to the mods folder).
export const MAX_ITEM_MODS = 50;
const ITEM = /^\d{1,20}$/;
const ACCOUNT = /^\d{1,10}$/;

// The 32-bit id of the Steam account signed in now, as text, from `reg query` output; null when Steam says none (0:
// Steam is not running, or nobody is signed in) or the value is missing.
export function parseActiveUser(text) {
  const hex = String(text ?? '').match(/^\s*ActiveUser\s+REG_DWORD\s+0x([0-9a-f]{1,8})\s*$/im)?.[1];
  const id = hex ? parseInt(hex, 16) : 0;
  return id > 0 ? String(id) : null;
}
export function activeAccount() {
  const r = spawnSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', '/v', 'ActiveUser'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  return r.status === 0 ? parseActiveUser(r.stdout) : null;
}

// Steam's text format (VDF, as in .acf and .vdf files): "key" "value" pairs and "key" { ... } blocks, // comments.
// Returns the top level as an object without a prototype (keys such as __proto__ are plain keys); throws on text that is
// not in that shape. A key given twice keeps its first value.
export function parseVdf(text) {
  let i = 0;
  const s = String(text);
  const skip = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; continue; }
      return;
    }
  };
  const token = () => {
    skip();
    if (i >= s.length) return null;
    if (s[i] === '{' || s[i] === '}') return { brace: s[i++] };
    if (s[i] === '"') {
      let out = '';
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\' && i + 1 < s.length) {
          const c = s[++i];
          out += c === 'n' ? '\n' : c === 't' ? '\t' : c;
        } else out += s[i];
      }
      if (i >= s.length) throw new Error('a quoted text is not closed');
      i++;
      return { text: out };
    }
    const start = i;
    while (i < s.length && !/[\s{}"]/.test(s[i])) i++;
    return { text: s.slice(start, i) };
  };
  const block = (depth, closed) => {
    if (depth > MAX_DEPTH) throw new Error('nested too deep');
    const obj = Object.create(null);
    for (;;) {
      const key = token();
      if (!key) { if (closed) throw new Error('a block is not closed'); return obj; }
      if (key.brace === '}') { if (!closed) throw new Error('a stray "}"'); return obj; }
      if (key.brace) throw new Error('a block without a name');
      const value = token();
      if (!value) throw new Error(`"${key.text.slice(0, 40)}" has no value`);
      const v = value.brace === '{' ? block(depth + 1, true) : value.brace ? null : value.text;
      if (v === null) throw new Error('a stray "}"');
      if (!Object.hasOwn(obj, key.text)) obj[key.text] = v;
    }
  };
  return block(0, false);
}

const isBlock = v => !!v && typeof v === 'object';

// The Workshop items `account` is subscribed to that Steam has installed, in the libraries `libraries` (their
// steamapps folders, as patcher/game.mjs steamLibraries gives them): { items: [{ item, dir, dirs }] (by item id; `dirs`:
// every library whose record lists it, in library order, as after a library move; `dir` the first), problems: [text] }
// (a library's record that could not be read; the others are still read).
export function subscribedItems({ account, libraries }) {
  const found = new Map(), problems = [];
  if (!ACCOUNT.test(String(account ?? ''))) return { items: [], problems };
  let full = false;
  for (const lib of libraries ?? []) {
    if (full) break;
    const acf = join(lib, 'workshop', `appworkshop_${APP_ID}.acf`);
    let root;
    try {
      if (statSync(acf).size > MAX_ACF) throw new Error('too large to be Steam\'s record');
      root = parseVdf(readFileSync(acf, 'utf8')).AppWorkshop;
    } catch (e) {
      if (e.code !== 'ENOENT') problems.push(`${acf}: ${e.code || e.message}`);
      continue;
    }
    const installed = isBlock(root?.WorkshopItemsInstalled) ? root.WorkshopItemsInstalled : null;
    const details = isBlock(root?.WorkshopItemDetails) ? root.WorkshopItemDetails : null;
    if (!installed || !details) continue;
    for (const item of Object.keys(details)) {
      const d = details[item];
      if (!ITEM.test(item) || !isBlock(d) || d.subscribedby !== String(account) || !isBlock(installed[item])) continue;
      const dir = join(lib, 'workshop', 'content', APP_ID, item);
      if (found.has(item)) { found.get(item).push(dir); continue; }
      if (found.size >= MAX_ITEMS) { problems.push(`more than ${MAX_ITEMS} subscribed items: the rest are not read`); full = true; break; }
      found.set(item, [dir]);
    }
  }
  const items = [...found].map(([item, dirs]) => ({ item, dir: dirs[0], dirs }))
    .sort((a, b) => (a.item.length - b.item.length) || (a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
  return { items, problems };
}

// How a Workshop item, or a folder in it, is named to the player.
export const itemLabel = (item, folder = null) => `Steam Workshop item ${item}${folder ? `\\${folder}` : ''}`;

// Why the mod folder `root` in an item is not read, or null. The same limits as a mod added to the mods folder
// (launcher/install.mjs: MAX_FILES files, MAX_MOD_BYTES in all), checked before any of its files is opened, and no link
// anywhere in it (Steam installs plain files; a link could lead the mod's files out of the item).
function modFolderProblem(root) {
  let files = 0, bytes = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isSymbolicLink()) return `it holds a link (${path.slice(root.length + 1)}), which a mod from the Steam Workshop may not`;
      // (folders count too, so a tree of empty folders is not walked without end)
      if (++files > MAX_FILES) return `it holds more than ${MAX_FILES} files and folders, too many for a mod`;
      if (e.isDirectory()) { stack.push(path); continue; }
      bytes += lstatSync(path).size;
      if (bytes > MAX_MOD_BYTES) return `it is larger than ${MAX_MOD_BYTES / 1024 / 1024} MB, too large to be a mod`;
    }
  }
  return null;
}

// The mods in the subscribed items: { status, account, mods, broken, items, problems }.
//   status: 'ok', or 'no-account' (Steam is not running or nobody is signed in: no item is read); account: the Steam
//   account the items are those of (null with 'no-account')
//   mods: as scanMods loads them, each with `workshop` (its item id); broken: scanMods' entries with `folder` naming
//   the item ("Steam Workshop item <id>\<folder>"), `sub` (the folder in the item) and `workshop`; items: how many
//   subscribed items were found in their folders.
// A mod folder in an item over the limits above, or holding a link: nothing in that item is read (scanMods reads an
// item's folders together), and each such folder is listed as broken.
export function workshopMods({ account = activeAccount(), libraries = null } = {}) {
  if (!account) return { status: 'no-account', account: null, mods: [], broken: [], items: 0, problems: [] };
  const { items, problems } = subscribedItems({ account, libraries: libraries ?? steamLibraries() });
  const mods = [], broken = [];
  let read = 0;
  const refuse = (item, error, sub = null) => broken.push({ folder: itemLabel(item, sub), sub, id: null, workshop: item, error });
  for (const { item, dirs } of items) {
    // (the first library that has the item's folder; none: listed, but not installed yet, or left behind by a library
    // move: the next look finds it)
    let dir = null, st = null;
    for (const d of dirs) {
      try { st = lstatSync(d); } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue;
        st = e;
      }
      dir = d;
      break;
    }
    if (!dir) continue;
    read++;
    if (st instanceof Error) { refuse(item, `its folder could not be read (${st.code || st.message})`); continue; }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      refuse(item, 'its folder is a link or not a folder, so it is not read (Steam installs items as plain folders)');
      continue;
    }
    let found;
    try {
      const folders = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && existsSync(join(dir, e.name, 'mod.json')));
      if (folders.length > MAX_ITEM_MODS) { refuse(item, `it holds more than ${MAX_ITEM_MODS} mods, so it is not read`); continue; }
      const unsafe = folders.map(e => [e.name, modFolderProblem(join(dir, e.name))]).filter(([, why]) => why);
      if (unsafe.length) {
        for (const [sub, why] of unsafe) refuse(item, `${why}; nothing in this Workshop item is read until it is fixed`, sub);
        continue;
      }
      found = scanMods(dir);
    } catch (e) {
      refuse(item, `its folder could not be read (${e.code || e.message})`);
      continue;
    }
    for (const m of found.mods) { m.workshop = item; mods.push(m); }
    for (const b of found.broken) broken.push({ ...b, folder: itemLabel(item, b.folder), sub: b.folder, workshop: item });
  }
  return { status: 'ok', account, mods, broken, items: read, problems };
}

// Every mod the loader can play: those in `modsDir` (the loader's mods folder; scanMods, which throws when the folder
// cannot be listed, as before) and those in the subscribed Workshop items (`workshop()`; any failure there leaves the
// mods folder's mods as they are). The same mod id in two places (the mods folder and an item, or two items; loaded or
// broken): none of its copies loads, and each loaded copy is listed as broken (`conflict: true`) with which copy to
// remove.
// -> { mods (sorted by id), broken, own (scanMods' result for the mods folder as it is, before any Workshop copy is
// weighed: what a program reads, see programMods), workshop: { status ('ok' | 'no-account' | 'unreadable'), account
// (undefined with 'unreadable'), items, problems } }
export function findAllMods(modsDir, { workshop = () => workshopMods() } = {}) {
  const own = scanMods(modsDir);
  let ws;
  try { ws = workshop(); } catch (e) {
    ws = { status: 'unreadable', account: undefined, mods: [], broken: [], items: 0, problems: [String(e?.message ?? e)] };
  }
  const place = x => x.workshop ?? 'mods';
  const entries = [
    ...own.mods.map(m => ({ id: m.id, place: 'mods', folder: basename(m.dir), mod: m })),
    ...own.broken.filter(b => b.id).map(b => ({ id: b.id, place: 'mods', folder: b.folder })),
    ...ws.mods.map(m => ({ id: m.id, place: place(m), folder: basename(m.dir), mod: m })),
    ...ws.broken.filter(b => b.id).map(b => ({ id: b.id, place: place(b), folder: b.sub })),
  ];
  const byId = new Map();
  for (const e of entries) byId.set(e.id, [...(byId.get(e.id) ?? []), e]);
  const refused = new Set(), dupes = [];
  for (const [id, list] of byId) {
    const places = [...new Set(list.map(e => e.place))];
    if (places.length < 2) continue;
    const ownFolders = [...new Set(list.filter(e => e.place === 'mods').map(e => `mods\\${e.folder}`))];
    const items = places.filter(p => p !== 'mods');
    for (const e of list.filter(x => x.mod)) {
      const others = places.filter(p => p !== e.place).map(p => (p === 'mods' ? `the mods folder (${ownFolders.join(', ')})` : itemLabel(p)));
      const advice = !ownFolders.length ? 'unsubscribe from all but one of these Workshop items'
        : items.length > 1 ? `delete ${ownFolders.join(', ')} and unsubscribe from all but one of the Workshop items`
          : `delete ${ownFolders.join(', ')} (Steam keeps the Workshop copy up to date), or unsubscribe from the Workshop item to keep that copy`;
      refused.add(e.mod);
      dupes.push({
        folder: e.place === 'mods' ? e.folder : itemLabel(e.place, e.folder), sub: e.place === 'mods' ? null : e.folder,
        id, workshop: e.place === 'mods' ? null : e.place, conflict: true,
        error: `the same mod (${id}) is also in ${others.join(' and ')}: none of its copies plays until only one is left; ${advice}`,
      });
    }
  }
  const mods = [...own.mods, ...ws.mods].filter(m => !refused.has(m))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    mods, broken: [...own.broken, ...ws.broken, ...dupes], own,
    workshop: { status: ws.status, account: ws.account, items: ws.items, problems: ws.problems },
  };
}

// What a program is given (launcher/core.mjs programRefusal, the bundles written for its session), from findAllMods'
// result `found`: the mods folder as the program reads it itself (`--loader`), so exactly what it plays: { mods, broken,
// conflicts }. A Workshop mod is not among them (it plays when the loader starts the game itself); listed in `broken`
// with why, so a mod there that requires one is told the reason. `conflicts`: the ids of the mods folder's copies that
// are also in a Workshop item: no copy plays, so a program, which would play the mods folder's copy, is not started
// while one of them is switched on.
export function programMods(found) {
  const ownIds = new Set(found.own.mods.map(m => m.id));
  const workshopOnly = found.mods.filter(m => m.workshop && !ownIds.has(m.id)).map(m => ({
    folder: itemLabel(m.workshop, basename(m.dir)), id: m.id,
    error: 'it is from your Steam Workshop subscriptions, and programs read only the loader\'s mods folder',
  }));
  return {
    mods: found.own.mods, broken: [...found.own.broken, ...workshopOnly],
    conflicts: [...new Set(found.broken.filter(b => b.conflict && !b.workshop).map(b => b.id))],
  };
}

// One line for the log about what was read: the Workshop mods by id, version and item, so the log tells which item's
// code played.
export function workshopNote(r) {
  const w = r.workshop;
  const listed = r.mods.filter(m => m.workshop), bad = r.broken.filter(b => b.workshop).length;
  const which = listed.length ? `: ${listed.map(m => `${m.id} ${plain(String(m.version).slice(0, 40))} from item ${m.workshop}`).join(', ')}` : '';
  if (w.status === 'no-account') return 'Steam Workshop: not read (Steam is not running, or nobody is signed in): mods from your Workshop subscriptions are not listed';
  if (w.status === 'unreadable') return `Steam Workshop: your subscriptions could not be read (${w.problems.join('; ')}): mods from them are not listed`;
  return `Steam Workshop: ${w.items} subscribed item(s) read, ${listed.length} mod(s) in them${bad ? `, ${bad} that cannot load` : ''}${which}` +
    (w.problems.length ? ` (not read: ${w.problems.join('; ')})` : '');
}
