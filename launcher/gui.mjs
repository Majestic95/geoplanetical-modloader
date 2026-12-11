// The launcher's window: a small HTTP server on 127.0.0.1 serves the page in launcher/gui-page.mjs and a JSON API, and the page opens
// in a Microsoft Edge app window (no address bar), or the default browser if Edge is missing. Every API call carries a
// random token, so no web page and no other user's program can drive the launcher (the token is in the window's
// command line, which programs of the same Windows user can read). The process is what serves the patched
// code to the game's workers, so it stays alive while a game session runs even if the window is closed; otherwise it
// exits on Quit or when the window has been gone for 15 seconds (150 in a default-browser tab, which is throttled when
// hidden). Only one launcher runs at a time (a named-pipe lock).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { changeGroups } from '../patcher/mods.mjs';
import { PAGE as PAGE_SCRIPTS, PAGE_BUNDLE } from '../patcher/session.mjs';
import { declaresPageOptions } from '../patcher/page-options.mjs';
import { findGame, gameRunning, steamExe, steamPath } from '../patcher/game.mjs';
import { PIN, frozenPlaces } from '../patcher/frozen.mjs';
import {
  VERSION, PRODUCT, MODS, PROGRAMS, LOG, BASE, makeLog, readSettings, saveSettings, isEnabled, chooseMods, launchBlocker, buildMods, playSession,
  MAX_PROGRAMS, sameExe, isConfirmed, downloaded, programName, programProblem, programRefusal, handOffRefusal, startProgram, programArgs,
  playChoice, frozenGame, chosenGame, prepareFrozen, noModsMessage, takeLock, FROZEN_NOT_READY, outsideMods,
  untrusted, trustKey, confirmTrusted, programSession,
} from './core.mjs';
import { repairPlaces, frozenStatus, copyIn, steamDownload, isAbort, openSteamConsole } from './freeze.mjs';
import { installMods, itemsFromPage, readChosen, MAX_BYTES } from './install.mjs';
import { scanPrograms, programStamp, programLook, readOptions } from './programs.mjs';
import { findAllMods, programMods, workshopNote, activeAccount } from './workshop.mjs';
import PAGE from './gui-page.mjs';

const LOG_LINES = 400;
// Request bodies: small for every action, larger for a dropped mod or program (its files in base64, a third larger;
// launcher/install.mjs caps the unpacked size at MAX_BYTES).
const BODY_MAX = 65536;
const INSTALL_BODY_MAX = Math.ceil(MAX_BYTES * 1.4) + 65536;
const GONE_MS = 15000;
// A mod's description as the window shows it: at most this many characters, without control or direction
// characters (patcher/mods.mjs only requires it to be non-empty text).
export const DESCRIPTION_MAX = 300;
const ERROR_MAX = 600;
// eslint-disable-next-line no-control-regex
export const shortText = (s, max) => { const t = String(s).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
// What a mod says it changes, cut: at most CHANGES_MAX items in all, each cut like a description, longer.
const CHANGES_MAX = 1000;
const shortChanges = groups => {
  let left = CHANGES_MAX;
  return groups.map(g => {
    const items = g.items.slice(0, Math.max(left, 0)).map(c => shortText(c, 1000));
    left -= items.length;
    return { ...g, group: g.group ? shortText(g.group, 120) : g.group, items };
  }).filter(g => g.items.length);
};
const GONE_MS_BROWSER = 150000;
export async function runGui({ dryRun, port, gameDirArg, noWindow }) {
  if (!await takeLock()) {
    makeLog(() => {})('another launcher is already open; this one closes');
    if (noWindow) console.log('another launcher is already open');
    else await messageBox(`The ${PRODUCT} is already open. Use the window that is already running (check the taskbar).`);
    process.exit(1);
  }
  const token = randomBytes(16).toString('hex');
  const tokenBytes = Buffer.from(token);
  const sameToken = t => { const b = typeof t === 'string' ? Buffer.from(t) : null; return !!b && b.length === tokenBytes.length && timingSafeEqual(b, tokenBytes); };
  const lines = [];
  let logSeq = 0; // lines ever logged: the page redraws the log when it changes (the kept list stops growing at LOG_LINES)
  const log = makeLog(line => { lines.push(line); logSeq++; if (lines.length > LOG_LINES) lines.shift(); });
  // No console in the packaged launcher: an unexpected error is logged and shown, and the process keeps serving the game.
  // During a session that may mean the mods stopped being served: the window turns red (problem).
  const unexpected = e => { log(`unexpected error: ${e?.stack || e}`); if (phase === 'playing') problem = true; };
  process.on('uncaughtException', unexpected);
  process.on('unhandledRejection', unexpected);
  const settings = readSettings();
  if (gameDirArg) { settings.gameDir = gameDirArg; saveSettings(settings, log); }
  const steam = steamExe();
  // The two games (launcher/core.mjs chosenGame): `live`, the Steam game (findGame), and the frozen copy in `places`
  // (patcher/frozen.mjs), whose last check is `frozen` ({ status: 'checking' | 'ready' | 'missing' | 'other' | 'broken'
  // | 'unavailable', problem }). `task`: the frozen copy being set up ({ kind, step, done, total, mb, command,
  // clipboard, abort }; launcher/freeze.mjs), one at a time.
  let live = findGame(settings.gameDir || null);
  const places = frozenPlaces();
  let frozen = places ? { status: 'checking', problem: null } : { status: 'unavailable', problem: 'Windows does not say where programs keep their data (LOCALAPPDATA), so the frozen game has nowhere to go.' };
  let task = null;
  const current = () => chosenGame(settings, frozenGame(places, frozen.status === 'ready'), live);
  const frozenSaves = () => !!places && existsSync(join(places.data, 'saves'));
  // The mods: the loader's mods folder and the subscribed Steam Workshop items (launcher/workshop.mjs); `workshop`: what
  // was read from Steam's records ({ status, account, items, problems }); `found`: the whole result (what a program is
  // given: programMods). Read again by scan(), which logs what changed there.
  const none = { mods: [], broken: [] };
  let mods = [], broken = [], workshop = { status: 'ok', account: null, items: 0, problems: [] }, workshopSaid = null;
  let found = { ...none, own: none, workshop };
  const scan = () => {
    const r = findAllMods(MODS);
    ({ mods, broken, workshop } = r);
    found = r;
    const said = workshopNote(r);
    if (said !== workshopSaid) { workshopSaid = said; log(said); }
  };
  scan();
  // phase: ready (choose and start) | building | playing ; message: the latest notice or refusal ; notice: what the
  // last action did when it succeeded (a mod added), until the next action
  // problem: the mods may not be active in the game (red); warning: a page script failed, the game runs modded (amber)
  // lastEnd: how the last session ended ({ kind: 'ok' | 'warn' | 'bad', text }), kept until the next start or the
  // player dismisses it (after a session the loader is ready again: Play again)
  let phase = 'ready', message = null, notice = null, problem = false, warning = false, lastSeen = Date.now(), browsing = false;
  let lastEnd = null, consoleAt = 0;
  let wroteCopy = false; // this session wrote mods into the frozen game (launcher/core.mjs playSession)
  let running = { at: 0, value: false };
  // starting: a program is being started ; handedOff: { at, name, pid } of the last program started (core.mjs)
  let starting = false, handedOff = null;
  // While a program starts, and while it reads the switches and the mods folder after it started, nothing here changes
  // them and nothing else starts the game.
  const programBusy = () => (starting ? 'A program is being started: wait for it.' : handOffRefusal(handedOff));
  // The programs list as the settings file holds it: a program's installer may have added one while the loader is
  // open, and every change made here is saved at once. Read before each change and each save of the settings.
  // (Kept as they are when the file does not read as settings, or the last save failed: the list here is then the
  // newer one.)
  let lastSaveOk = true;
  const save = () => { lastSaveOk = saveSettings(settings, log); };
  const freshPrograms = () => {
    if (!lastSaveOk) return;
    const onDisk = readSettings();
    if (onDisk.unreadable) return;
    settings.programs = onDisk.programs;
  };
  // A program's file is checked for each poll of the window: the answer is kept a few seconds (a sleeping drive), and
  // not checked again while the mods are built or a game session is served (a slow drive must not hold that up).
  const problems = new Map();
  const problemOf = exe => {
    const known = problems.get(exe);
    if (phase !== 'ready') return known ? known.problem : null;
    if (known && Date.now() - known.at < 5000) return known.problem;
    const problem = programProblem(exe);
    problems.set(exe, { at: Date.now(), problem });
    return problem;
  };
  // A program folder's stamp (launcher/programs.mjs: the SHA-256 of all its files), what the player's confirmation is
  // tied to. For the window it is kept while a quick look at the folder (paths, sizes, times) finds it unchanged; a
  // start always hashes it again (programStamp). Not looked at during a session.
  const stamps = new Map();
  const stampOf = dir => {
    const known = stamps.get(dir);
    if (phase !== 'ready' || (known && Date.now() - known.at < 5000)) return known ? known.stamp : null;
    const look = programLook(dir);
    if (known && look && known.look === look) { known.at = Date.now(); return known.stamp; }
    const stamp = look ? programStamp(dir) : null;
    stamps.set(dir, { at: Date.now(), look, stamp });
    return stamp;
  };
  // The programs the window lists: program folders (launcher/programs.mjs; key: the program's id) and programs added
  // in the settings (Add program, or an installer; key: the full path). An added entry for a file inside the programs
  // folder is not listed: the folder's own program (or its refusal) is what counts there, with its own confirmation.
  // `settings.playWith` is the key of the one Play starts the game through; one that is no longer listed is dropped.
  let folderPrograms = [], brokenPrograms = [];
  // (also through the real paths: a junction, a subst drive or a short 8.3 name can reach the same folder)
  const within = (root, p) => { const r = relative(root, p); return !!r && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r); };
  const inProgramsFolder = exe => {
    if (within(PROGRAMS, exe)) return true;
    try { return within(realpathSync.native(PROGRAMS), realpathSync.native(exe)); } catch { return false; }
  };
  const programList = () => [
    ...folderPrograms.map(q => ({ key: q.id, source: 'folder', id: q.id, dir: q.dir, exe: q.exe, name: q.name, version: q.version, description: q.description, author: q.author, builds: q.builds, options: q.options ?? [] })),
    ...settings.programs.filter(p => !inProgramsFolder(p.exe))
      .map(p => ({ key: p.exe, source: 'added', exe: p.exe, name: programName(p), entry: p, builds: null })),
  ];
  const rescanPrograms = () => {
    let scanned = true;
    try { ({ programs: folderPrograms, broken: brokenPrograms } = scanPrograms(PROGRAMS)); } catch (e) {
      folderPrograms = []; brokenPrograms = [{ folder: 'programs', error: `the programs folder could not be read (${e.code || e.message})` }];
      scanned = false;
    }
    let changed = false;
    if (settings.playWith && !programList().some(q => q.key === settings.playWith)) {
      log('the program switched on is no longer listed: Play starts the game itself');
      if (phase === 'ready') message = 'The program that was switched on is no longer listed: Play now starts the game itself.';
      delete settings.playWith; changed = true;
    }
    // (confirmations of program folders that are gone are dropped: one that comes back is asked again)
    for (const id of Object.keys(settings.confirmedPrograms ?? {})) {
      if (!folderPrograms.some(q => q.id === id) && !brokenPrograms.some(b => b.id === id)) { delete settings.confirmedPrograms[id]; changed = true; }
    }
    // (and so are its options switched on; not when the folder could not be listed: that says nothing about what is gone)
    if (scanned) for (const id of Object.keys(settings.programOptions ?? {})) {
      if (!folderPrograms.some(q => q.id === id) && !brokenPrograms.some(b => b.id === id)) { delete settings.programOptions[id]; changed = true; }
    }
    if (changed) save();
  };
  rescanPrograms();
  // (a program folder: confirmed for exactly the files there now; an added program: as before, by its path)
  const programConfirmed = q => (q.source === 'folder'
    ? Object.hasOwn(settings.confirmedPrograms ?? {}, q.id) && settings.confirmedPrograms[q.id] === stampOf(q.dir)
    : isConfirmed(q.entry));
  const programFits = (q, game) => !q.builds || (!!game && q.builds.includes(game.build));
  // The options of program folder `q` switched on for the folder's stamp `stamp` (programs.mjs readOptions): recorded with
  // the stamp of the files the player switched them on for, so a program that changed shows them off and asks again.
  const optionsOn = (q, stamp, options = q.options ?? []) => {
    const on = q.source === 'folder' && stamp && Object.hasOwn(settings.programOptions ?? {}, q.id) ? settings.programOptions[q.id] : null;
    return on ? options.filter(o => Object.hasOwn(on, o.id) && on[o.id] === stamp) : [];
  };
  // The options as the window shows them, read again whenever the folder's stamp changes: what the player sees (and
  // answers) is the file of the stamp the page sends back, never text from an earlier scan beside a newer stamp.
  const shownOptions = new Map();
  const optionsAt = (q, stamp) => {
    if (q.source !== 'folder' || !stamp) return [];
    const known = shownOptions.get(q.id);
    if (known && known.stamp === stamp) return known.options;
    let options = [];
    try { options = readOptions(q.dir); } catch { /* the next scan lists the program as broken */ }
    shownOptions.set(q.id, { stamp, options });
    return options;
  };
  const gameIsRunning = () => {
    if (Date.now() - running.at > 3000) {
      try { running = { at: Date.now(), value: gameRunning() }; } catch { running = { at: Date.now(), value: false }; }
    }
    return running.value;
  };
  log(`${PRODUCT} ${VERSION} (window). Single player only. Frozen game: build ${PIN.build} (game ${PIN.version}); playing the ${playChoice(settings)} game.`);
  if (!live) log(settings.gameDir ? `the saved game folder does not hold the game: ${settings.gameDir}` : 'Geoplanetical was not found in the Steam libraries');
  if (!steam) log('Steam was not found on this PC');

  // The frozen copy's state, checked again (about a second; it only reads). An interrupted replacement is repaired
  // once, here, before the window can start anything: the lock makes this the only loader working on that folder.
  // Marked as being checked meanwhile, so nothing starts the copy while it is read.
  // Only the latest check's answer counts: one started earlier and ending later must not mark the copy ready while
  // a newer one still reads it.
  let checkSeq = 0;
  const checkFrozen = async () => {
    if (!places) return;
    const mine = ++checkSeq;
    frozen = { status: 'checking', problem: null };
    let found;
    try { found = await frozenStatus(places); } catch (e) { found = { status: 'unreadable', problem: `The frozen game could not be checked (${e.code || 'unknown error'}). Click Refresh to check it again.` }; }
    if (mine !== checkSeq) return;
    frozen = found;
    log(`frozen game: ${frozen.status}${frozen.problem ? ` (${frozen.problem})` : ''}`);
  };
  if (places) {
    try { await repairPlaces(places, log); } catch (e) { log(`could not tidy the frozen game's folder (${e.code || 'unknown error'})`); }
    checkFrozen();
  }

  // A session is over (Play, a dry run, a program's session): the loader is ready again, the end result is kept for
  // the window (lastEnd), and what may have changed meanwhile is read again (the mods folder, the Steam game, the
  // programs list, the frozen copy, whose own files the session put back).
  // (a program's hand-off is over too: its session waited for it to exit; the window-gone timer is left as it is,
  // so a window closed during the session still ends the loader at once)
  const endSession = (kind, text) => {
    phase = 'ready'; message = null; notice = null; wroteCopy = false; handedOff = null;
    lastEnd = text ? { kind, text } : null;
    try { live = findGame(settings.gameDir || null); } catch (e) { log(`could not look for the Steam game again after the session: ${e?.message || e}`); }
    try { scan(); } catch (e) {
      // (never the previous list: a mod removed meanwhile must not play from memory)
      mods = []; broken = []; found = { ...none, own: none, workshop };
      log(`could not read the mods folder again after the session: ${e?.message || e}`);
      message = 'The mods folder could not be read again. Click Refresh.';
    }
    try { freshPrograms(); problems.clear(); } catch (e) { log(`could not read the programs again after the session: ${e?.message || e}`); }
    rescanPrograms();
    checkFrozen();
  };
  const endKind = () => (problem ? 'bad' : warning ? 'warn' : 'ok');
  // Why the frozen game cannot start now: being checked, or could not be read (often: the game runs; getting it
  // again would not help), or it must be got.
  const frozenRefusal = () => (frozen.status === 'checking' ? 'The frozen game is being checked: try again in a moment.'
    : frozen.status === 'unreadable' ? frozen.problem : FROZEN_NOT_READY);

  const state = () => {
    const game = current();
    // (mods that change code the chosen game runs outside its window: the page says what that means for them)
    let outside = new Set();
    try { outside = new Set(outsideMods(mods, game).map(m => m.id)); } catch { /* the game's archive cannot be read */ }
    return {
      version: VERSION, dryRun, phase, message, notice, problem, warning,
      steamFound: !!steam,
      play: playChoice(settings),
      pin: { build: PIN.build, version: PIN.version },
      frozen: { ...frozen, dir: places?.game ?? null, savesCopied: frozenSaves() },
      lastEnd,
      task: task && { kind: task.kind, step: task.step, done: task.done, total: task.total, mb: task.mb ?? null, command: task.command ?? null, clipboard: task.clipboard ?? null },
      live: live && { dir: live.dir, build: live.build, updating: live.updating, targetBuild: live.targetBuild },
      game: game && { dir: game.dir, build: game.build, updating: game.updating, targetBuild: game.targetBuild, frozen: !!game.frozen, ready: game.frozen ? game.ready : true },
      savedDir: settings.gameDir || null,
      gameRunning: phase === 'playing' ? true : gameIsRunning(),
      modsFolder: MODS,
      mods: mods.map(m => ({
        // (a mod's own texts are cut, as for a description: a mod from anyone's Workshop item could make them huge)
        id: m.id, name: shortText(m.name, 120), version: shortText(m.version, 40), author: m.author ? shortText(m.author, 120) : null,
        description: shortText(m.description, DESCRIPTION_MAX), requires: m.requires || [],
        builds: m.builds, changes: shortChanges(changeGroups(m)), scripts: m.scripts.length, wording: m.patches.some(p => p.bundle === PAGE_BUNDLE), options: declaresPageOptions(m), outside: outside.has(m.id), trusted: !untrusted(settings, [m]).length, trustKey: trustKey(m),
        fits: !!game && m.builds.includes(game.build), enabled: isEnabled(settings, m), workshop: m.workshop ?? null,
      })),
      // (error texts can quote a mod's or program's own file: cut and cleaned like a description)
      broken: broken.map(b => ({ folder: shortText(b.folder, 200), error: shortText(b.error, ERROR_MAX), workshop: b.workshop ?? null })),
      // (Steam's records of the Workshop subscriptions: 'ok', 'no-account' (Steam not running, or nobody signed in),
      // 'unreadable')
      workshop: { status: workshop.status, items: workshop.items, problems: workshop.problems.length },
      // stamp: what the confirmation dialog shows the player is sent back with the answer, so it confirms that, not
      // whatever is there by the time it arrives; changed: confirmed before, but the program has changed since
      programs: programList().map(q => ({
        key: q.key, source: q.source, exe: q.exe, name: q.name, version: q.version ?? null, author: q.author ?? null,
        description: q.description ? shortText(q.description, DESCRIPTION_MAX) : null, builds: q.builds,
        fits: programFits(q, game), confirmed: programConfirmed(q), problem: problemOf(q.exe),
        stamp: q.source === 'folder' ? stampOf(q.dir) : null,
        // (the program's own choices: shown as switches under it, their arguments added when it starts)
        options: (() => {
          const stamp = q.source === 'folder' ? stampOf(q.dir) : null, options = optionsAt(q, stamp), on = optionsOn(q, stamp, options);
          return options.map(o => ({ id: o.id, label: o.label, description: o.description, confirm: o.confirm, on: on.includes(o) }));
        })(),
        changed: q.source === 'folder' && Object.hasOwn(settings.confirmedPrograms ?? {}, q.id) && !programConfirmed(q),
      })),
      playWith: programList().some(q => q.key === settings.playWith) ? settings.playWith : null,
      brokenPrograms: brokenPrograms.map(b => ({ folder: b.folder, error: shortText(b.error, ERROR_MAX) })),
      log: lines, logSeq,
    };
  };

  const useFolder = dir => {
    const g = findGame(dir);
    if (!g) return 'That folder does not hold the game. Choose the folder with Geoplanetical.exe in it.';
    freshPrograms(); settings.gameDir = dir; save(); live = g;
    log(`game folder set: ${dir} (build ${g.build ?? 'unknown'})`);
    return null;
  };

  // Sets up the frozen copy in the background (launcher/freeze.mjs): `work({ onProgress, signal })`. Refused while
  // the loader is busy, a program was just handed the game, or the game runs (the copy may be in use).
  const freeze = (kind, work) => {
    if (phase !== 'ready') return 'The loader is busy.';
    if (task) return 'The frozen game is already being set up.';
    const busy = programBusy();
    if (busy) return busy;
    if (!places) return frozen.problem;
    if (frozen.status === 'checking') return 'The frozen game is being checked: try again in a moment.';
    try { running = { at: Date.now(), value: gameRunning() }; } catch (e) {
      log(`could not tell whether the game is running: ${e.message}`);
      return 'Could not tell whether Geoplanetical is running. Close it if it is, then try again.';
    }
    if (running.value) return 'Geoplanetical is running. Close it first: the frozen game may be in use.';
    const abort = new AbortController();
    task = { kind, step: 'starting', done: 0, total: 0, abort };
    message = null; notice = null;
    log(`setting up the frozen game (${kind})`);
    (async () => {
      try {
        await work({ onProgress: p => { if (task) Object.assign(task, p); }, signal: abort.signal });
        notice = `The frozen game is ready: build ${PIN.build} (game ${PIN.version}).`; message = null;
        log(`the frozen game is ready: build ${PIN.build}`);
      } catch (e) {
        if (isAbort(e)) { message = 'Cancelled. The frozen game was not changed.'; log('setting up the frozen game was cancelled'); } else {
          log(`the frozen game could not be set up: ${e.said ? e.message : e?.stack || e}`);
          message = e.said ? e.message : 'The frozen game could not be set up (see the log). It was not changed.';
        }
        notice = null;
      } finally {
        // (the new state first: until it is known, the task still holds Play and the other buttons)
        await checkFrozen();
        task = null; lastSeen = Date.now();
      }
    })();
    return null;
  };

  // Mods that change code outside the game window are played only once the player has confirmed them, and again when
  // their code changes (launcher/core.mjs untrusted): `given`, the window's answer; recorded here. Returns the refusal,
  // or null.
  // (the program list is read again first, as before any save, so an entry an installer added meanwhile is kept)
  const confirmTrust = (list, given) => confirmTrusted(settings, list, given, { save: () => { freshPrograms(); save(); }, log });

  const start = (body = {}) => {
    if (phase !== 'ready') return 'The loader is busy.';
    const busy = programBusy();
    if (busy) return busy;
    if (task) return 'Wait until the frozen game is set up, or cancel it.';
    const game = current();
    if (!game) return 'Choose the game folder first.';
    if (game.frozen && !game.ready) return frozenRefusal();
    if (!steam) return 'Steam was not found on this PC. The game needs Steam.';
    // (the Workshop mods listed are those of the Steam account signed in when the list was read: another account
    // since then, and the list is read again first; nobody signed in now, as when Steam was closed, changes nothing)
    const account = workshop.status !== 'unreadable' ? activeAccount() : null;
    if (account && account !== workshop.account) {
      try { scan(); } catch (e) {
        mods = []; broken = []; found = { ...none, own: none, workshop };
        log(`could not read the mods folder again: ${e?.message || e}`);
        return 'The mods folder could not be read again. Click Refresh.';
      }
      return 'The Steam account signed in has changed since the mod list was read: the list now shows its Steam Workshop mods. Check it, then press Play again.';
    }
    const { chosen, error } = chooseMods(mods, settings, game, broken);
    if (error) return error;
    if (!chosen.length) return noModsMessage(mods, settings, game);
    if (game.frozen && !dryRun) {
      const refused = confirmTrust(outsideMods(chosen, game), body.trust);
      if (refused) return refused;
    }
    const blocker = launchBlocker(settings, game);
    if (blocker) return blocker;
    // A failed check must not let a second copy start: the game's state is then unknown, so refuse.
    try { running = { at: Date.now(), value: gameRunning() }; } catch (e) {
      log(`could not tell whether the game is running: ${e.message}`);
      return 'Could not tell whether Geoplanetical is already running. Close it if it is, then press Play again.';
    }
    if (running.value) return 'Geoplanetical is already running. Close it, then press Play again.';
    phase = 'building'; problem = false; warning = false; message = 'Building the mods into the game’s code…';
    setTimeout(async () => {
      try {
        const built = buildMods(game, chosen, log);
        lastSeen = Date.now(); // the build blocks; polls queued meanwhile are read only after the next timer check
        if (built.error) { phase = 'ready'; message = built.error; return; }
        let frozenDir = null;
        if (game.frozen) {
          // (a dry run checks the copy, not Steam, and copies no saves) The check is the last step before the start.
          message = frozenSaves() || dryRun ? 'Checking the frozen game…' : 'Copying your Steam saves into the frozen game (once) and checking it…';
          const ready = await prepareFrozen(game, log, dryRun ? { saves: false, steam: false } : {});
          lastSeen = Date.now();
          if (ready.error) { phase = 'ready'; message = ready.error; checkFrozen(); return; }
          frozenDir = ready.dir;
        }
        if (dryRun) { log('dry run: everything checks out; the game was not started'); endSession('ok', 'Dry run: the mods were built and checked. The game was not started.'); return; }
        phase = 'playing'; lastEnd = null; wroteCopy = built.disk.size > 0; message = game.frozen ? 'Starting the frozen game…' : 'Starting the game through Steam…';
        // A worker that does not take the mods is shown at once (problem), not only when the game closes.
        // Page scripts: a throw stays a warning for the session; "did not run" lasts until a later page load runs them.
        // Wording changes not active: a warning until a later page load has them (broken: a problem, as for a worker).
        let pageFailed = false, pageMissing = false, wordingMissing = false;
        const onSwap = ({ bundle, status }) => {
          if (bundle === PAGE_BUNDLE && status !== 'broken') wordingMissing = status !== 'patched';
          else if (bundle !== PAGE_SCRIPTS) { if (status !== 'patched') problem = true; return; }
          else {
            if (status === 'broken') pageFailed = true;
            pageMissing = status === 'original';
          }
          warning = pageFailed || pageMissing || wordingMissing;
        };
        const end = await playSession({
          steam, frozen: frozenDir ? { dir: frozenDir, dataDir: game.dataDir, notes: game.notes } : null, disk: built.disk,
          port, payloads: built.payloads, scripts: built.scripts, chosen, log, onSwap,
        });
        problem = end.problem; warning = end.warning;
        endSession(endKind(), end.message); // (the frozen game is checked again: its own files were put back, or it says why not)
      } catch (e) {
        log(`error: ${e?.stack || e}`);
        problem = true;
        const text = 'Something went wrong (see the log). If the game opened, it may be running WITHOUT the mods: close it.';
        if (phase === 'building') { phase = 'ready'; message = text; } else endSession('bad', text);
      }
    }, 50);
    return null;
  };

  // Adds mods (launcher/install.mjs): `read` gives the install items. Returns the refusal, or null with `notice` set.
  const add = (read, from) => {
    if (phase !== 'ready') return 'Mods cannot be added while the game is starting or running.';
    const busy = programBusy();
    if (busy) return busy;
    let added, kept;
    try { ({ added, kept } = installMods(read(), MODS, { programsDir: PROGRAMS })); } catch (e) {
      log(`could not add ${from}: ${e.message}`);
      scan(); rescanPrograms();
      // (Windows refuses to move a folder while a program in it runs)
      const inUse = /\b(EPERM|EBUSY|EACCES)\b/.test(e.message) ? ' A file in it is in use: close the program (and the game), then add it again.' : '';
      return `Could not add it: ${e.message}${inUse}`;
    } finally {
      lastSeen = Date.now(); // the install blocks; polls queued meanwhile are read only after the next timer check
    }
    scan(); rescanPrograms(); problems.clear();
    for (const a of added) {
      log(`added ${a.kind === 'program' ? 'the program ' : ''}${a.name} ${a.version} to ${a.kind === 'program' ? 'programs' : 'mods'}\\${a.folder}` +
        (a.from.length ? ` (replaced folder ${a.from.join(', ')}${a.replaced.length ? `, version ${a.replaced.join(', ')}` : ''})` : ''));
    }
    if (kept) log(`the replaced copies could not be moved to the Recycle Bin; they are in ${kept}`);
    const game = current();
    const programs = added.filter(a => a.kind === 'program');
    // (a mod also in a subscribed Workshop item: neither copy plays until one is removed, launcher/workshop.mjs)
    const twice = added.filter(a => a.kind === 'mod' && broken.some(b => b.id === a.id && b.workshop));
    const unfit = added.filter(a => a.kind === 'mod' && !twice.includes(a) && (!game || !mods.find(m => m.id === a.id)?.builds.includes(game.build)));
    notice = `Added ${added.map(a => `${a.name} ${a.version}${a.kind === 'program' ? ' (a program)' : ''}${a.replaced.length ? ` (replacing ${a.replaced.join(', ')})` : ''}`).join(', ')}.` +
      (added.some(a => a.from.length) ? (kept ? ` The previous copy is kept in ${kept}.` : ' The previous copy is in the Recycle Bin.') : '') +
      (unfit.length ? ` ${unfit.map(a => a.name).join(', ')} ${unfit.length > 1 ? 'are' : 'is'} not made for your game version yet.` : '') +
      (programs.length ? ' Switch a program on in the list to play through it; the loader asks you once before it first starts it.' : '') +
      (twice.length ? ` ${twice.map(a => a.name).join(', ')} ${twice.length > 1 ? 'are' : 'is'} also in your Steam Workshop subscriptions: no copy plays until you remove one (see the list).` : '');
    return null;
  };

  // Why program `p` cannot be started now, or null: core.mjs programRefusal, then what needs Steam and Windows.
  const refuseProgram = (p, confirmed) => {
    const game = current();
    // (a program reads the mods folder itself, as it is: launcher/workshop.mjs programMods)
    const given = programMods(found);
    const refusal = programRefusal(p, { confirmed, dryRun, game, mods: given.mods, broken: given.broken, settings, saved: readSettings().enabled });
    // (a frozen game that is not ready: being checked, or unreadable, says so instead of "get it")
    if (refusal) return refusal === FROZEN_NOT_READY ? frozenRefusal() : refusal;
    const name = programName(p);
    // (a mod switched on in both the mods folder and a Workshop item: the window says no copy plays, but the program
    // would play the mods folder's copy)
    // (one the program would not play anyway, switched off or not made for this game version, does not stop it)
    const both = given.conflicts.filter(id => isEnabled(settings, { id }) && given.mods.some(m => m.id === id && m.builds.includes(game.build)));
    if (both.length) {
      return `${both.map(id => `The mod ${id}`).join(', ')} ${both.length > 1 ? 'are' : 'is'} both in the mods folder and in your Steam Workshop ` +
        `subscriptions, and no copy plays until only one is left (see the list). Delete the mods folder's copy or unsubscribe from the Workshop item, then start ${name} again.`;
    }
    const blocker = programBusy() || (task ? 'Wait until the frozen game is set up, or cancel it.' : null) || launchBlocker(settings, game);
    if (blocker) return blocker;
    try { running = { at: Date.now(), value: gameRunning() }; } catch (e) {
      log(`could not tell whether the game is running: ${e.message}`);
      return `Could not tell whether Geoplanetical is already running. Close it if it is, then start ${name} again.`;
    }
    if (running.value) return `Geoplanetical is already running. Close it, then start ${name} again.`;
    return null;
  };

  const quit = () => {
    if (phase === 'building') return 'Wait until the mods are built: the game is about to start.';
    if (starting) return 'Wait until the program has started.';
    if (phase === 'playing') {
      log('quit while the game was running: parts of the game that restart now run WITHOUT the mods served through its window.' +
        (wroteCopy ? ' The mods written into the frozen game stay until it closes; the loader puts its own files back the next time it opens ' +
          '(even if a program is still waiting to start the game: start it again from the loader then).' : ''));
    }
    if (task) { task.abort.abort(); log('quit while the frozen game was being set up: it was not changed (the partial copy is removed next time)'); }
    log('launcher closed');
    setTimeout(() => process.exit(problem ? 1 : 0), 200);
    return null;
  };

  const handle = async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    // Only this launcher's own address (no DNS-rebound host name), and the token before anything else is read.
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return send(403, { error: 'forbidden' });
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(400, { error: 'bad request' }); }
    if (req.method === 'GET' && url.pathname === '/') {
      if (!sameToken(url.searchParams.get('t'))) return send(403, 'Forbidden', 'text/plain');
      lastSeen = Date.now();
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
      return send(200, PAGE, 'text/html');
    }
    if (!url.pathname.startsWith('/api/') || !sameToken(req.headers['x-token'])) return send(403, { error: 'forbidden' });
    lastSeen = Date.now();
    let body = {};
    // A drop is refused before its (large) body is read while a game session runs: reading it would hold up the
    // process that serves the game.
    if (url.pathname === '/api/install' && (phase !== 'ready' || starting)) {
      return send(200, { error: 'Mods cannot be added while the game is starting or running.', state: state() });
    }
    if (req.method === 'POST') {
      const max = url.pathname === '/api/install' ? INSTALL_BODY_MAX : BODY_MAX;
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > max) return send(413, { error: max === BODY_MAX ? 'too large' : `What was dropped is too large to be a mod or a program (over ${MAX_BYTES / 1024 / 1024} MB).` });
      }
      try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { error: 'bad json' }); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    }
    // A refused action is shown in the window's banner until the next action (message), unless a session is under way.
    const reply = (error = null) => {
      if (error && phase === 'ready') { message = error; notice = null; }
      return send(200, { error, state: state() });
    };
    const done = (keepNotice = false) => { if (phase === 'ready') { message = null; if (!keepNotice) notice = null; } return reply(); };
    switch (`${req.method} ${url.pathname}`) {
      case 'GET /api/state': return reply();
      case 'POST /api/toggle': {
        const m = mods.find(x => x.id === body.id);
        if (phase !== 'ready') return reply('Mods cannot be switched while the game is starting or running.');
        const busy = programBusy();
        if (busy) return reply(busy);
        if (!m) return reply('No such mod.');
        const game = current();
        if (!game || !m.builds.includes(game.build)) return reply(`${m.name} cannot run on this game version.`);
        freshPrograms();
        settings.enabled[m.id] = !isEnabled(settings, m); save();
        return done();
      }
      case 'POST /api/gamedir': {
        if (phase !== 'ready') return reply('The game folder cannot be changed now.');
        if (programBusy()) return reply(programBusy());
        const dir = typeof body.dir === 'string' ? body.dir.trim().replace(/^"|"$/g, '') : '';
        const e = dir ? useFolder(dir) : 'Enter the game folder.';
        return e ? reply(e) : done();
      }
      case 'POST /api/browse': {
        if (phase !== 'ready') return reply('The game folder cannot be changed now.');
        if (programBusy()) return reply(programBusy());
        if (browsing) return reply('A dialog is already open.');
        browsing = true;
        let dir;
        try { dir = await browseFolder(); } finally { browsing = false; } // asynchronous: polling goes on meanwhile
        lastSeen = Date.now();
        if (phase !== 'ready') return reply('The game folder cannot be changed now.');
        if (programBusy()) return reply(programBusy()); // a program may have been started while the dialog was open
        const e = dir ? useFolder(dir) : null;
        return e ? reply(e) : done();
      }
      case 'POST /api/rescan': {
        if (phase !== 'ready') return reply('Wait until the session is over.');
        const busy = programBusy();
        if (busy) return reply(busy);
        live = findGame(settings.gameDir || null); scan();
        freshPrograms(); problems.clear(); rescanPrograms();
        if (!task) checkFrozen();
        return done();
      }
      case 'POST /api/play-with': {
        // (Play starts the game through this program; null: Play starts it itself. One program at a time.)
        if (phase !== 'ready') return reply('Programs cannot be switched while the game is starting or running.');
        const busy = programBusy();
        if (busy) return reply(busy);
        freshPrograms();
        if (body.key == null) delete settings.playWith;
        else {
          const q = programList().find(x => x.key === body.key);
          if (!q) return reply('No such program.');
          settings.playWith = q.key;
        }
        save();
        log(body.key == null ? 'Play starts the game itself' : `Play starts the game through ${programList().find(x => x.key === body.key).name}`);
        return done();
      }
      case 'POST /api/play': {
        if (phase !== 'ready') return reply('The game cannot be changed now.');
        const busy = programBusy();
        if (busy) return reply(busy);
        if (body.which !== 'live' && body.which !== 'frozen') return reply('No such game.');
        freshPrograms(); settings.play = body.which; save();
        log(`playing the ${body.which} game`);
        return done();
      }
      case 'POST /api/freeze-live': {
        if (!live || live.build !== PIN.build || live.updating) {
          return reply(`Your Steam game is not build ${PIN.build} (game ${PIN.version}) now${live?.build ? ` but ${live.build}` : ''}, so it cannot be copied. Download that build with Steam instead.`);
        }
        const src = live.dir;
        return reply(freeze('copy from the Steam game', o => copyIn(src, places, { ...o, log, what: 'Your Steam game' })));
      }
      case 'POST /api/freeze-folder': {
        if (phase !== 'ready') return reply('The loader is busy.');
        if (task) return reply('The frozen game is already being set up.');
        if (browsing) return reply('A dialog is already open.');
        browsing = true;
        let dir;
        try { dir = await browseFolder({ frozen: true }); } finally { browsing = false; }
        lastSeen = Date.now();
        if (!dir) return done();
        return reply(freeze(`copy from ${dir}`, o => copyIn(dir, places, { ...o, log })));
      }
      case 'POST /api/freeze-download': {
        // (refused before Steam's folder is looked up: that runs PowerShell, which must not hold up a game session)
        if (phase !== 'ready') return reply('The loader is busy.');
        if (task) return reply('The frozen game is already being set up.');
        const steamDir = steamPath();
        if (!steam || !steamDir) return reply('Steam was not found on this PC.');
        return reply(freeze('download with Steam', o => steamDownload({ steam, steamDir, places, onStatus: o.onProgress, signal: o.signal, log })));
      }
      case 'POST /api/freeze-cancel': {
        if (task) task.abort.abort();
        return reply();
      }
      case 'POST /api/steam-console': {
        // (only while the loader waits for the player to paste the download command: the console may have been closed)
        if (!task || task.kind !== 'download with Steam' || task.step !== 'waiting' || !steam) return reply('Steam’s console is opened only while the loader waits for the download.');
        if (Date.now() - consoleAt < 2000) return reply(); // (a double click opens it once)
        consoleAt = Date.now();
        openSteamConsole(steam, log);
        return reply();
      }
      case 'POST /api/dismiss': {
        lastEnd = null;
        return reply();
      }
      case 'POST /api/install': {
        const e = add(() => itemsFromPage(body), 'what was dropped');
        return e ? reply(e) : done(true);
      }
      case 'POST /api/add': {
        if (phase !== 'ready') return reply('Mods cannot be added while the game is starting or running.');
        if (programBusy()) return reply(programBusy());
        if (browsing) return reply('A dialog is already open.');
        browsing = true;
        let file;
        try { file = await chooseModFile(); } finally { browsing = false; }
        lastSeen = Date.now();
        if (!file) return done();
        const e = add(() => readChosen(file), file);
        return e ? reply(e) : done(true);
      }
      case 'POST /api/start': return reply(start(body));
      case 'POST /api/program-add': {
        if (phase !== 'ready') return reply('Programs can be added when no game session is running.');
        if (browsing) return reply('A dialog is already open.');
        freshPrograms();
        if (settings.programs.length >= MAX_PROGRAMS) return reply(`At most ${MAX_PROGRAMS} programs: remove one first.`);
        browsing = true;
        let file;
        try { file = await chooseProgramFile(); } finally { browsing = false; }
        lastSeen = Date.now();
        if (!file) return done();
        if (phase !== 'ready') return reply('Programs can be added when no game session is running.');
        const problem = programProblem(file);
        if (problem) return reply(`That cannot be added: ${problem}.`);
        if (inProgramsFolder(file)) return reply('That program is in the programs folder, so it is listed from there already (with its own program.json).');
        // Picked in the dialog: the player chose this file, so its first start needs no further confirmation, unless
        // it was downloaded from the internet (Windows does not ask when it starts this way).
        freshPrograms();
        if (settings.programs.length >= MAX_PROGRAMS) return reply(`At most ${MAX_PROGRAMS} programs: remove one first.`);
        let p = settings.programs.find(o => sameExe(o.exe, file));
        const known = !!p;
        if (!p) { p = { exe: file }; settings.programs.push(p); }
        const fromInternet = downloaded(file);
        if (fromInternet) delete p.confirmed; else p.confirmed = p.exe;
        save();
        if (!known) log(`program added: ${file}${fromInternet ? ' (downloaded from the internet)' : ''}`);
        notice = (known ? `${programName(p)} is already in the list.` : `Added ${programName(p)} (${file}). Switch it on in the mods list to play through it, with the mods switched on here.`) +
          (fromInternet ? ' It was downloaded from the internet, so the loader asks you once before it first starts it.' : '');
        return done(true);
      }
      case 'POST /api/program-remove': {
        if (phase !== 'ready') return reply('Programs can be removed when no game session is running.');
        freshPrograms();
        if (folderPrograms.some(q => q.id === body.key)) return reply('That program is in the programs folder: delete its folder there to remove it (Settings, Open programs folder).');
        const i = settings.programs.findIndex(p => p.exe === body.key);
        if (i < 0) return reply('No such program.');
        const [p] = settings.programs.splice(i, 1);
        if (settings.playWith === p.exe) delete settings.playWith;
        save();
        log(`program removed from the list: ${p.exe}`);
        return done();
      }
      case 'POST /api/program-option': {
        // One of a program folder's own options switched on or off. On, an option with a question needs the player's
        // answer to it for exactly the files the dialog showed (body.stamp), as a program's start does.
        if (phase !== 'ready') return reply('Options cannot be changed while the game is starting or running.');
        const busy = programBusy();
        if (busy) return reply(busy);
        freshPrograms(); rescanPrograms();
        if (typeof body.on !== 'boolean') return reply('Say whether the option is switched on or off.');
        const q = programList().find(x => x.key === body.key && x.source === 'folder');
        if (!q) return reply('No such option.');
        // (the files hashed now, then their options read again: what is recorded is these files' option, and switching
        // one on needs the stamp of the files the window showed it for)
        const stamp = programStamp(q.dir);
        if (!stamp) return reply(`${q.name}'s folder could not be read. Drop its zip again to reinstall it.`);
        let fresh;
        try { fresh = readOptions(q.dir); } catch (e) { return reply(`${q.name} cannot be used: ${e.message}`); }
        const o = fresh.find(x => x.id === body.option);
        if (!o) return reply('No such option.');
        const all = Object.hasOwn(settings.programOptions ?? {}, q.id) ? { ...settings.programOptions[q.id] } : {};
        if (body.on) {
          if (body.stamp !== stamp || programStamp(q.dir) !== stamp) return reply(`${q.name} changed while you were looking at it: look at the option again, then switch it on again.`);
          if (o.confirm && body.confirmed !== true) return reply(`${o.label} needs your answer first.`);
          all[o.id] = stamp;
          log(`option switched on for ${q.name}${q.version ? ` ${q.version}` : ''}: ${o.label} (${o.args.join(' ')})${o.confirm ? ', its question answered yes' : ''}`);
        } else {
          delete all[o.id];
          log(`option switched off for ${q.name}: ${o.label}`);
        }
        settings.programOptions = { ...(settings.programOptions ?? {}), [q.id]: all };
        if (!Object.keys(all).length) delete settings.programOptions[q.id];
        save();
        if (!lastSaveOk) return reply('The settings could not be saved (see the log): the change lasts only until the loader closes.');
        return done();
      }
      case 'POST /api/program-start': {
        if (phase !== 'ready') return reply('The loader is busy.');
        freshPrograms(); rescanPrograms(); problems.clear();
        const q = programList().find(x => x.key === body.key);
        if (!q) return reply('No such program.');
        // A program folder: its files are hashed now, and that is what counts: confirmed before, or confirmed in the
        // dialog for exactly the files it showed (body.stamp).
        const folderStamp = q.source === 'folder' ? programStamp(q.dir) : null;
        if (q.source === 'folder') {
          if (!folderStamp) return reply(`${q.name} cannot be started: its folder could not be read. Drop its zip again to reinstall it.`);
          const problemNow = programProblem(q.exe);
          if (problemNow) return reply(`${q.name} cannot be started: ${problemNow}. Drop its zip again to reinstall it.`);
          if (body.confirmed === true && body.stamp !== folderStamp) return reply(`${q.name} changed while you were asked: look at it again, then confirm it again.`);
        }
        const isKnown = q.source === 'folder' ? settings.confirmedPrograms?.[q.id] === folderStamp : isConfirmed(q.entry);
        // (a program folder as a program entry: its own name, and confirmed when the player confirmed these very files)
        const p = q.source === 'added' ? q.entry : { exe: q.exe, name: q.name, ...(isKnown ? { confirmed: q.exe } : {}) };
        const refusal = refuseProgram(p, body.confirmed === true);
        if (refusal) return reply(refusal);
        if (!programFits(q, current())) return reply(`${q.name} is not made for this game version (build ${current()?.build}): it plays build ${q.builds.join(', ')}.`);
        if (!isConfirmed(p)) {
          if (q.source === 'added') p.confirmed = p.exe;
          else settings.confirmedPrograms = { ...(settings.confirmedPrograms ?? {}), [q.id]: folderStamp };
          log(`confirmed by the player: start the program ${q.name}${q.version ? ` ${q.version}` : ''} (${q.exe})`);
          save();
        }
        // Right before Windows starts it: a program folder is hashed once more, so files changed since (by anything
        // else on the PC) are not started under this confirmation.
        const startIt = opts => {
          if (q.source === 'folder' && programStamp(q.dir) !== folderStamp) {
            return Promise.resolve({ error: 'its files changed just now: look at it again, then confirm it again' });
          }
          return startProgram(p.exe, BASE, { ...opts, extra });
        };
        const name = programName(p);
        // (the arguments of its own options switched on, for exactly these files)
        // (read again now, after folderStamp: the arguments are those of the files that stamp is, as checked again right
        // before the start)
        let extra = [];
        if (q.source === 'folder') {
          let fresh;
          try { fresh = readOptions(q.dir); } catch (e) { return reply(`${q.name} cannot be started: ${e.message}`); }
          if (programStamp(q.dir) !== folderStamp) return reply(`${q.name} changed just now: look at it again, then start it again.`);
          extra = optionsOn(q, folderStamp, fresh).flatMap(o => o.args);
        }
        // The frozen game: the program is given the copy's folder (--game) after the same check as Play (it checks
        // the folder again itself, and keeps its own saves for it). Mods that change code outside the game window are
        // confirmed by the player first, then written into the copy for the program's session (core.mjs
        // programSession, --written), and this window follows that session until the copy is put back.
        const game = current();
        // (the mods folder as it is: what the program itself reads, launcher/workshop.mjs programMods)
        const given = programMods(found);
        const outside = game.frozen ? outsideMods(chooseMods(given.mods, settings, game, given.broken).chosen ?? [], game) : [];
        if (outside.length) {
          const refused = confirmTrust(outside, body.trust);
          if (refused) return reply(refused);
        }
        let gameDir = null, built = null, session = null;
        starting = true;
        let started;
        try {
          if (outside.length) {
            // (a program reads the mods itself and only takes the simulation the loader writes: campaign rules and
            // order choices are the program's to read, so they are left out of this build)
            const chosen = chooseMods(given.mods, settings, game, given.broken).chosen.map(m => ({ ...m, campaignRules: [], orderChoices: [] }));
            built = buildMods(game, chosen, log);
            lastSeen = Date.now(); // the build blocks; polls queued meanwhile are read only after the next timer check
            if (built.error) return reply(built.error);
          }
          if (game.frozen) {
            const ready = await prepareFrozen(game, log, { saves: false });
            if (ready.error) { checkFrozen(); return reply(ready.error); }
            gameDir = ready.dir;
          }
          if (built?.disk.size) {
            problem = false; warning = false; // (before the session: onProblem may report as soon as the program runs)
            const written = [...built.disk.keys()];
            let running;
            const runs = new Promise(r => { running = r; });
            session = programSession({
              name, frozen: { dir: gameDir, dataDir: game.dataDir, notes: game.notes }, disk: built.disk, log,
              start: () => startIt({ gameDir, written }), onStarted: running,
              onProblem: () => { problem = true; }, // (shown at once, as for Play)
            });
            // Either it runs (the session goes on) or the session ended first: nothing written, or the start failed.
            const first = await Promise.race([runs.then(s => ({ started: s })), session.then(end => ({ end }))]);
            started = first.started ?? { error: first.end.error ?? 'it ended at once' };
          } else started = await startIt({ gameDir });
        } finally { starting = false; }
        lastSeen = Date.now();
        if (started.error) {
          log(`could not start ${name} (${p.exe}): ${started.error}`);
          if (session) checkFrozen();
          return reply(`${name} could not be started: ${started.error}`);
        }
        if (session) {
          phase = 'playing'; wroteCopy = true; lastEnd = null;
          message = `${name} plays the frozen game. The mods that change the simulation stay written into it until ${name} and the game have closed.`;
          handedOff = { at: Date.now(), name, pid: started.pid };
          log(`started ${name} (${p.exe} ${programArgs(BASE, gameDir, [...built.disk.keys()], extra)}); it starts the frozen game itself, with the mods switched on here`);
          session.then(end => { problem = end.problem; endSession(endKind(), end.message); }, e => {
            log(`error: ${e?.stack || e}`);
            problem = true;
            endSession('bad', 'Something went wrong (see the log). The frozen game\'s own files are put back once the game has closed (Refresh checks again).');
          });
          return reply();
        }
        handedOff = { at: Date.now(), name, pid: started.pid }; lastEnd = null;
        log(`started ${name} (${p.exe} ${programArgs(BASE, gameDir, [], extra)}); it starts the ${gameDir ? 'frozen ' : ''}game itself, with the mods switched on here`);
        notice = `Started ${name}. It starts the ${gameDir ? 'frozen ' : ''}game itself, with the mods switched on here: follow its own window. You can close this one.`;
        return done(true);
      }
      case 'POST /api/open': {
        if (body.what === 'programs') { try { mkdirSync(PROGRAMS, { recursive: true }); } catch { /* said below */ } }
        const target = body.what === 'log' ? LOG : body.what === 'mods' ? MODS : body.what === 'programs' ? PROGRAMS
          : body.what === 'saves' && places ? join(places.data, 'saves') : null;
        if (!target || !existsSync(target)) return reply('Nothing to open yet.');
        const child = spawn(body.what === 'log' ? 'notepad' : 'explorer', [target], { detached: true, stdio: 'ignore' });
        child.on('error', e => log(`could not open ${target}: ${e.message}`));
        child.unref();
        return reply();
      }
      case 'POST /api/quit': return reply(quit());
      default: return send(404, { error: 'not found' });
    }
  };
  const server = createServer((req, res) => handle(req, res).catch(e => {
    log(`request error: ${e?.message || e}`);
    try { if (!res.headersSent) res.writeHead(500); res.end(); } catch { /* connection gone */ }
  }));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/?t=${token}`;
  log(`window address: http://127.0.0.1:${server.address().port}/ (private to this launcher)`);
  // A default-browser tab is throttled when hidden (a poll a minute at worst), so it gets a longer grace than the Edge
  // window, which is started with background throttling off.
  let goneMs = GONE_MS;
  if (noWindow) console.log(`launcher page: ${url}`); // testing: no window, the address on stdout
  else openWindow(url, log, () => { goneMs = GONE_MS_BROWSER; });

  // The window is gone when the page stops polling. Outside a game session that ends the launcher; during one the
  // launcher keeps serving the game and ends when the session ends.
  setInterval(() => {
    if (Date.now() - lastSeen < goneMs) return;
    if (phase === 'playing' || phase === 'building' || starting) return; // (starting: a program, maybe with files written for it)
    // A copy being made finishes first; waiting for Steam's download ends with the window (nobody would see it end).
    if (task && ['starting', 'waiting', 'downloading'].includes(task.step) && task.kind === 'download with Steam') {
      if (!task.abort.signal.aborted) { log('window closed while waiting for Steam\'s download: stopped waiting'); task.abort.abort(); }
      return;
    }
    if (task) return;
    log('window closed; launcher exiting');
    process.exit(problem ? 1 : 0);
  }, 2000).unref?.();
  await new Promise(() => {}); // run until exit
}

// Edge app window with its own profile (so it opens as a separate window, not a tab), else the default browser
// (onBrowser() is called then). Background throttling is off so the page keeps polling behind a fullscreen game.
function openWindow(url, log, onBrowser) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const edge = roots.map(r => join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(p => existsSync(p));
  if (edge) {
    const profile = join(process.env.LOCALAPPDATA || process.env.TEMP || '.', 'GeoplaneticalModLauncher', 'window');
    try { mkdirSync(profile, { recursive: true }); } catch { /* Edge creates it */ }
    spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--window-size=1000,860', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding'], { detached: true, stdio: 'ignore' })
      .on('error', e => { log(`Microsoft Edge could not be started (${e.message}); using the default browser`); onBrowser(); openDefault(url, log); })
      .unref();
    log('opened the launcher window (Microsoft Edge app window)');
    return;
  }
  onBrowser();
  openDefault(url, log);
}

function openDefault(url, log) {
  spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
    .on('error', e => log(`the launcher window could not be opened (${e.message}); open the loader again`))
    .unref();
  log('opened the launcher in the default browser');
}

// Runs a PowerShell command without a console window; resolves its trimmed output ('' on any failure).
function powershell(command) {
  return new Promise(resolve => {
    let out = '';
    const child = spawn('powershell', ['-NoProfile', '-STA', '-NonInteractive', '-Command', command], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', d => { out += d; });
    child.on('error', () => resolve(''));
    child.on('close', code => resolve(code === 0 ? out.trim() : ''));
  });
}

// The Windows folder picker: for the Steam game's folder, or (`frozen`) a folder holding the pinned build to copy.
// Resolves the folder, or null if cancelled. The command is constant (no user input; the pin is digits).
async function browseFolder({ frozen = false } = {}) {
  const what = frozen
    ? `Choose a folder holding Geoplanetical build ${PIN.build} (game ${PIN.version}). It is copied, never changed.`
    : 'Choose the Geoplanetical game folder (the one with Geoplanetical.exe)';
  const dir = await powershell('Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; ' +
    `$d.Description = '${what}'; ` +
    '$f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; ' +
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; if ($d.ShowDialog($f) -eq "OK") { $d.SelectedPath }');
  return dir || null;
}

// The Windows file picker for Add mod: a mod's .zip, or the mod.json in its folder. Resolves the file, or null if
// cancelled. The command is constant (no user input).
async function chooseModFile() {
  const file = await powershell('Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; ' +
    "$d.Title = 'Add a mod or a program: choose its .zip file, or the mod.json or program.json inside its folder'; " +
    "$d.Filter = 'Mod or program (.zip, mod.json, program.json)|*.zip;mod.json;program.json|All files|*.*'; " +
    '$f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; ' +
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; if ($d.ShowDialog($f) -eq "OK") { $d.FileName }');
  return file || null;
}

// The Windows file picker for Add program: a program's .exe. Resolves the file, or null if cancelled. The command is
// constant (no user input).
async function chooseProgramFile() {
  const file = await powershell('Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; ' +
    "$d.Title = 'Add a program that starts the game with these mods (its .exe file)'; " +
    "$d.Filter = 'Programs (*.exe)|*.exe'; " +
    '$f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; ' +
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; if ($d.ShowDialog($f) -eq "OK") { $d.FileName }');
  return file || null;
}

// A Windows message box: the windowed launcher's only way to speak when it has no window (it has no console).
export function messageBox(text) {
  const quoted = String(text).replace(/['‘-‛]/g, "''"); // PowerShell also ends strings at curly quotes
  return powershell(`Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('${quoted}', '${PRODUCT}')`);
}
