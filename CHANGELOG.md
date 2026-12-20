# Changelog

## 0.15.0 (not released yet)

- **The frozen game moves to game 1.2.8 (build `27533061`).** It replaces 1.2.3 (`27215608`): the window shows the
  copy as an older version until the new one is in place, by the same three ways as before (copy from the Steam game
  while it is that build, download it with Steam, or copy a folder); the new copy replaces the old once it checks. It
  is still about 4.1 GB, with the same free space needed. Saves: for games saved in 1.2.0 to 1.2.7 the game shows its own
  warning that they might be incompatible (as in the Steam game after its update) and may not load or play correctly;
  a game saved with mods also needs those mods ported to 1.2.8. Saves from 1.1.5 or earlier are not supported, and
  1.2.8 saves are for 1.2.8 only; the loader leaves the saves folder as it is.
  Mods and programs need porting to the new build (their `builds`).
- **Campaign rules and order choices (format 4) work on game 1.2.8.** Its list of campaign rules has a new field the
  loader refused, and its window code now holds a map so large that adding an order choice never finished.
- When your Steam saves are copied into the frozen game (once, before it is first played), the older autosaves are
  copied too: game 1.2.8 keeps them in a folder of their own (`autosaves-local`), beside its saves. A frozen game that
  already has its saves stays as it is.
- When Steam cannot download the frozen game, the loader says so at once, with Steam's reason. Before, it went on showing
  the download as running for up to four hours.
- No change to the mod format.

## 0.14.0 (2026-12-10)

- **Campaign settings and order choices from mods (mod format 4).** A mod can now offer the player choices, declared
  as data in its `mod.json`; the loader writes the code for them into the game's window, the same for every mod, so a
  mod still never adds code there.
  - `campaignRules`: settings the game shows with its own gameplay rules, on the new game screen and in the settings,
    in English and French (other languages show the English). Chosen before a campaign starts, then fixed; saved with
    the campaign. The mod that adds the rule to the simulation must be switched on: before the game starts, the loader
    checks the simulation holds exactly the declared rule and refuses the mods otherwise, since the game could not
    start a campaign. So a mod with rules plays only in the frozen game.
  - `orderChoices`: one extra choice on an order on the loader's list; today, ordering public buildings. Its default
    sends the game's own order; another choice travels in the price request and inside the order itself, so the price
    shown is the one for that choice and every copy of the simulation applies it. It can be shown only under chosen
    values of a campaign rule.
  - Refused with a message naming the mod's `mod.json`: a rule declared twice, a default that is not a choice, text
    with markup, quotes, braces or line breaks, an order not on the list, and more (see
    [docs/mod-format.md#campaign-rules-and-order-choices](docs/mod-format.md#campaign-rules-and-order-choices)). Two
    mods declaring the same rule, or a choice on the same order, are refused naming both.
  - With no mod using them, the game's window is exactly as before, and existing mods build byte for byte as before.
  - Multiplayer launchers that read format 3 refuse a format-4 mod and play the others: put these fields in a
    companion mod that requires yours.
- The window and the text menu say when a mod adds choices to the game's window.

## 0.13.0 (2026-12-08)

- **Mods from the Steam Workshop.** The loader also plays mods from the Workshop items your own Steam account is
  subscribed to. Subscribe to a mod's item in Steam and it appears in the list, marked **Steam Workshop**, with its
  switch; Steam keeps it up to date, and unsubscribing removes it.
  - A mod in an item is the same mod folder as in `mods`, at the item's top level (the item's own top-level
    `mod.json`, the game's mod menu entry, is not read). One item can hold several mods. See
    [docs/mod-format.md#mods-in-steam-workshop-items](docs/mod-format.md#mods-in-steam-workshop-items).
  - Only items Steam lists as installed and subscribed to by the account signed in now are read, from Steam's own
    records; another account's items on a shared PC are not. When Steam is not running, the window says the Workshop
    mods are not listed (start Steam, then **Refresh**). When another account signs in to Steam before **Play**, the
    list is read again first.
  - An item holds at most 50 mods, and a mod folder in it at most 5000 files and folders and 32 MB (about the limits
    of a mod added to the `mods` folder) and no links; otherwise that item's mods are not read, and the window says why.
  - The same mod in the `mods` folder and an item, or in two items: none of its copies plays, and each says what to
    remove.
  - Mods that change the simulation are confirmed before they first play, as for any mod.
  - Programs (such as a multiplayer launcher) still get exactly the `mods` folder: a Workshop mod plays when the
    loader starts the game itself, and the window says so when a program is switched on. While a mod switched on in
    the `mods` folder is also in an item, a program is not started.
- The text menu (`--console`) shows the texts of mods (names, authors, change lists, errors) without control characters.
- No change to the mod format.

## 0.12.0 (2026-12-07)

- **The frozen game moves to game 1.2.3 (build `27215608`).** It replaces 1.2.0 (`27016717`): the window shows the
  copy as an older version until the new one is in place, by the same three ways as before (copy from the Steam game
  while it is that build, download it with Steam, or copy a folder); the new copy replaces the old once it checks. It
  is still about 4.1 GB, with the same free space needed. Saves: for games saved in 1.2.0 the game shows its own
  warning that they may not be compatible (as in the Steam game after its update) and may not load or play
  correctly; a game saved with mods also needs those mods ported to 1.2.3. Saves from 1.1.5 or earlier are not
  supported, and 1.2.3 saves are for 1.2.3 only; the loader leaves the saves folder as it is.
  Mods and programs need porting to the new build (their `builds`). The game keeps the same layout as 1.2.0 (the same
  four bundles beside its archive, loaded the same way; the game's own code mods, new in 1.2.2, reach the simulation
  by another path), so nothing else changes in the loader.
- **Program options.** A program folder can ship a `loader-options.json`: choices shown as boxes in the program's row, each
  passed to the program as arguments when it is ticked, with an optional question the player answers first.
  - It is read as strictly as `program.json`.
  - An option is remembered for exactly the program's files: a changed program shows it off and asks again.
  - Older loaders ignore the file. See [docs/authoring.md#programs](docs/authoring.md#programs).
- No change to the mod format.

## 0.11.0 (2026-12-01)

- **The frozen game moves to game 1.2.0 (build `27016717`).** It replaces 1.1.5 (`26734764`): the window shows the
  copy as an older version until the new one is in place, by the same three ways as before (copy from the Steam game
  while it is that build, download it with Steam, or copy a folder); the new copy replaces the old once it checks. It
  is still about 4.1 GB, with the same free space needed. Saves: games saved in 1.1.5 or earlier are not supported in
  1.2.0 (they stay in the list but may not load), and 1.2.0 saves are for 1.2.0 only; the loader leaves the saves
  folder as it is.
  Mods and programs need porting to the new build (their `builds`). The game keeps the same layout as 1.1.5 (the same
  four bundles beside its archive, loaded the same way), so nothing else changes in the loader.
- **Port tool (`tools/port-patches.mjs`), for mod authors:** each edit now gets one verdict, ok, CHECK or FAIL, and
  the report ends with their count. An edit is no longer reported "ok" when the tool could not trace one of its names
  to the new build, when a rename lands on a name the replacement declares itself, or when a name the replacement
  declares is also a name of the game code around it: it is reported CHECK, with the reason (also when a helper
  function of the mod cannot be read). A text the tool cannot read exactly is never
  rewritten: the edit is a FAIL, and such a test file is not written (a "FAIL not written" line). Names bound inside
  the mod's own helper functions stay as they are (they were renamed like the game's locals, sometimes into a
  duplicate declaration). A name after a spread (`{...o}`) is ported. Regular expressions are read as one piece: a
  quote inside one no longer made the tool misread the rest of a file (a stray backtick at its end). In test files, a
  quoted one-letter fixture key or label ('X', 'A Austria') stays, a test's own locals in code it runs stay, and a
  name changed in some places of a text but not others is reported.
- No change to the mod format.

## 0.10.0 (2026-11-19)

- **A cleaner window.** The main view shows one line for the game (ready, not set up, older, being set up), then
  the mods: each with its switch, its version and its `description` from `mod.json` (shown for the first time, up to 300 characters), what
  stops it from playing right under it, and a **Details** link for everything else (what it changes, page scripts,
  wording, requirements), closed by default. **Play** sits at the bottom. Everything used less often moved to
  **Settings**: which game to play (frozen or Steam), the
  frozen game (get it again, its saves), the Steam game's folder, programs (Open programs folder; Add program, and Remove for programs added that way), the mods folder,
  the log.
- **First-start setup.** When the frozen game is chosen and missing, older or broken, the window opens on a setup
  step that says what the frozen game is and asks before anything happens: "Get game 1.1.5 from Steam now?", with
  the size, the free space needed and the player's part (one paste). On yes, it shows Steam's download as four
  steps (console opens, paste, Steam downloads, the loader copies and checks), the command with **Copy again** and
  **Open Steam's console again**, and progress. "I already have game 1.1.5" covers copying the Steam game (it names
  Steam's Betas page, where Steam may offer that version) or a folder. A second step invites the player to drop
  their first mods. **Settings**, **Run setup again** brings it back. Nothing is downloaded or copied without a click,
  as before.
- **Play again.** When a session ends (the game closed, a dry run, a program's session), the loader is ready again
  instead of ending on a "session over" screen that needed a restart: the result stays in a banner (green, amber or red, as before) until the next
  start or until the player dismisses it, and the mods folder, the Steam game, the programs and the frozen game are
  read again. Each check of the frozen game (after a session, Refresh, setting it up) now marks it as being checked, and Play and a program's start wait until it is done.
- Installing mods: the player README and the README say plainly to download a mod's `.zip` from its author's page
  and drop it on the window, without unzipping it. No mod is named or linked by the loader.
- **Programs listed with the mods, installed like mods.** A program (such as a multiplayer launcher) can ship as a
  folder with a `program.json` (format 1: `id`, `name`, `version`, `description`, `exe`, optional `author` and
  `builds`; docs/authoring.md#programs). Dropped on the window like a mod, it is installed into a new `programs`
  folder beside `mods` (a newer version replaces the older one), and listed with the mods, marked **Program**, with a
  switch: switched on (one at a time), the main button reads **Play with** and its name and starts the game through
  it, as **Play with** did before. Before a program folder's first start the loader shows its full path and asks the
  player, and asks again whenever any file in its folder changes (the confirmation is tied to a SHA-256 of the whole
  folder, checked again right before each start). A drop may now be up to 160 MB (each mod in it still at most 32
  MB). At most 8 program folders are listed; two with one id are both refused. Programs added with **Add program** or by an installer's settings entry are listed and switched on the same
  way; how a program is started (`--loader`, `--game`, `--written`) is unchanged. New settings keys, the loader's
  own: `playWith`, `confirmedPrograms`.
- No change to the mod format.

## 0.9.0 (not released on its own; first released in 0.10.0)

- **The frozen game moves to game 1.1.5 (build `26734764`), the version with Mars.** It replaces 1.1.0 (`26519199`):
  the window shows the copy as an older version until the new one is in place, by the same three ways as before (copy
  from the Steam game while it is that build, download it with Steam, or copy a folder); the new copy replaces the old
  once it checks. It is about 4.1 GB; free space needed: about 5 GB, and to download it with Steam about 4 GB more on
  Steam's drive (about 9 GB if they share a drive; the player README now says so). Saves: games saved in 1.1.0 or
  earlier are not supported in 1.1.5 (they stay in the list but may not load), and 1.1.5 saves are for 1.1.5 only;
  the loader leaves the saves folder as it is.
  Mods need porting to the new build (their `builds`). The game keeps the same layout as 1.1.0 (the same four bundles
  beside its archive, loaded the same way), so nothing else changes in the loader.

## 0.8.0 (2026-11-10)

- **The frozen game moves to game 1.1.0 (build `26519199`).** It replaces 1.0.8 (`26403824`): the window shows the
  copy as an older version until the new one is in place, by the same three ways as before (copy from the Steam game
  while it is that build, download it with Steam, or copy a folder); the new copy replaces the old once it checks.
  Saves stay where they are; game 1.1.0 warns that older saves may not load correctly. Mods need porting to the new
  build (their `builds`).
- **Mods that change the simulation, from game 1.0.9 on.** The game now runs its simulation and helper workers
  (market, war theatre, save codec) in a Node process of its own, loaded from `resources\app.asar.unpacked`, out of
  reach of the debugging port. The loader writes the patched code into its frozen game's folder just before the start
  (the original kept beside it) and puts the original back once no Geoplanetical process runs; a copy left changed by
  a crash or by quitting the loader during play is put back the next time the loader opens or checks it, and never
  while the game runs. The Steam game is never written: on it, such a mod is refused at Play with a message saying it
  plays only in the frozen game. The window and the player README say plainly that such code runs with the same access
  to the PC as any program. Short notes the written code leaves as Node loads it confirm it in the log (`mods active
  (...)`); a bundle that never started is no longer reported as "most likely ran the UNMODDED game". No format change:
  the patched text is built byte for byte as before. `patcher/launch.mjs` refuses such mods and points to the loader.
- **The player confirms such mods once.** Before a mod that changes code the game runs outside its window first plays
  (Play, or a program started from the loader), the window asks the player to confirm it, and again whenever its version
  or its patches change (`trusted` in `launcher-settings.json`: the mod id, its version and a hash of its patches); the
  text menu asks the same.
- **Edits may not add Node access.** The loader refuses an edit (to any bundle but `app.bundle.js`) that adds
  `require(`, `process.` or `process[`, `import(`, `eval(`, `Function(`, `module.`, `module[`, `exports.` or `exports[`,
  `__dirname` or `__filename` near it (also as `?.` calls, tagged templates, spreads, or through `globalThis.` and the
  like; a property of the same name, such as the game's own `l.exports[n]`, is not one), whatever `determinismOk` says: a check against mistakes, not a sandbox. Mods that pass it build byte for byte as
  before.
- **Programs get such mods too.** When the player starts a program (such as a multiplayer launcher) with the frozen
  game and such a mod switched on, the loader writes those bundles into the frozen game first, passes their names with
  `--written`, and keeps its window in a session until the program has exited and the game has closed, then puts the
  game's own files back ([docs/authoring.md](docs/authoring.md#programs)). With the Steam game it refuses, as for Play.
- The loader reads a game file kept beside the archive only when it matches the size and SHA-256 the archive records
  for it.
- **Author tools: `tools/asar_extract.py` copies unpacked files.** Since game 1.0.9 the worker bundles (including
  `simulation-worker.bundle.js`) and `renderer/runtime-data/` are kept beside the archive in `app.asar.unpacked`; the
  tool skipped them without a word. It now copies them, refusing any whose size, or SHA-256 when the index records one,
  differs from the archive's index, refuses archive paths that would leave the output folder, prints what it wrote, and fails when a prefix
  matches nothing. Files inside the archive come out byte for byte as before.

## 0.7.0 (2026-11-04)

- **Mod format 3: wording changes.** A patch to `app.bundle.js`, the game's main-page bundle, can now correct the
  game's own English and French text ([docs/mod-format.md](docs/mod-format.md#wording-changes)), and only that: an edit
  must stay inside the quotes of one entry of the game's language tables, and the new text is at most 4096 characters
  and may not contain `<`, an HTML entity, `${` or `"` (checked after its escapes are read). Code, keys, new entries,
  every string outside those tables and the entries wording the game's saves and save settings, quitting, pause menu,
  mods screens and confirmation buttons are refused, because that bundle runs beside the game's functions for saves. The loader replaces
  the bundle before any of it runs, on every page load, and reports it as `mods active (app.bundle.js)` or names what
  went wrong; if the changed text cannot be used, the game's own bundle runs and the window shows an amber warning. The
  page may be reloaded at the start of a session to do this, never on a re-attach. The window lists which mods change
  wording, and the log names each entry changed.
- **Fixed: a patch the loader could not deliver was silently dropped.** A patch to `app.bundle.js` passed every check,
  built, and then never reached the game. Now a patch to it needs `"format": 3`, and a patch to any other bundle that is
  not a worker (`i18n-bootstrap.bundle.js`, or a typo) is refused when the mod is read, with a message naming the patch.
- Patched worker code is unchanged, byte for byte. Mods of formats 1 and 2 load as before, and loader 0.6.0 lists a
  format-3 mod as needing a newer loader.

## 0.6.0 (not released on its own; first released in 0.7.0)

- **The frozen game:** the loader plays one version of the game, build `26403824` (game 1.0.8), from its own copy in
  `%LOCALAPPDATA%\GeoplaneticalModLauncher\game`, which Steam updates do not change: a game update no longer stops the
  mods. The window offers three ways to get the copy, once: copy the Steam game while it is that build; download that
  build with Steam (the loader puts `download_depot 940230 940231 6610280059570798071` on the clipboard and opens
  Steam's console; the player pastes it, and when the console log says it is complete the loader copies Steam's
  download into its own folder and removes Steam's); or copy a folder the player already has. The loader always
  writes the copy itself, so it has the permissions of the player's own folder. Every copy is checked against the
  pin (the archive's size and index, every file outside the archive, and once the whole archive) before it is used,
  and the frozen game is checked again as the last step before each start, then started from the folder as checked.
  There is one copy: a newer pin's copy replaces the old one once it is checked.
- The frozen game is started from its folder with the loader's debugging port, its own `--user-data-dir`, Steam's ids
  in its environment, and Steam running (refused otherwise). Its saves are its own: the first time, the Steam game's
  saves are copied into it (only read, never overwritten); Steam Cloud does not back them up, and the window says so.
- **Frozen or live:** the window lets the player choose the frozen game (the default) or the live Steam game, which
  works as before. Mods are matched against the chosen game's build. `launcher-settings.json` keeps the choice as
  `play`.
- Programs: when the player plays the frozen game, **Play with** passes its folder as well:
  `<program> --loader "<loader folder>" --game "<frozen game folder>"`
  ([docs/authoring.md](docs/authoring.md#programs)).
- `patcher/launch.mjs --frozen` plays the frozen game from the command line.
- The game code the loader reads from `app.asar` (live or frozen) is checked against the archive's own SHA-256
  record of each file; a damaged game file is refused instead of being patched.
- The text menu (`--console`) now takes the same one-at-a-time lock as the window. Programs started by name
  (`tasklist`, `clip`, `powershell`) are never taken from the loader's current folder.
- No change to the mod format: `builds` lists the builds a mod is made for, now the loader's frozen build.

## 0.5.0 (2026-11-03)

- Page scripts: [docs/mod-format.md](docs/mod-format.md#page-scripts) now says how to read the game's language: the game
  writes it into the page as `<html lang>` and changes it there when the player switches language.
- **Programs:** the window can start another program with the mods switched on here, such as a multiplayer launcher.
  The player clicks **Add program...** once and chooses the program's `.exe`; its **Play with** button then starts it
  as `<program> --loader "<the loader's folder>"`, in a console window of its own. The program reads the mods folder
  and the switches and starts the game itself; the loader does not. A program's installer can add an entry to
  `launcher-settings.json`; the loader then shows its full path and asks once before the first start. A program is
  refused when the loader's own Play would be (the game running or being updated, switched-on mods that cannot load
  together). See [docs/authoring.md](docs/authoring.md#programs).
- A mod id or a patch id must be text: a number such as `123`, or `null` or `true`, is now refused with a message
  naming the file (loader 0.4.0 took `123` as the mod "123"). A patch `bundle` written as a list is refused too.
  (`requires` entries were already checked.) Mods with ids in quotes, which is every mod written to the format, are
  unaffected.

## 0.4.0 (2026-11-03)

- Add mods from the window: drop a mod's zip file or folder onto it, or click **Add mod...** and choose the zip (or
  the `mod.json` inside a folder). The loader checks the whole mod with its strict reader before anything in the
  `mods` folder changes, replaces every installed copy of the same mod (same `id`, whatever its version) and moves
  the replaced copy to the Recycle Bin, keeps the mod's on/off switch, and puts everything back if a step fails.
  Added files are marked as downloaded from the internet, as Windows' own Extract All does. A zip of the mod folder,
  of the files inside it, of a repository holding the mod, or of several mods at once all work. See
  [docs/authoring.md](docs/authoring.md#7-release).
- **Refresh** button: shows mods added to the `mods` folder by hand without restarting the loader.
- Mod format 2: page scripts ([docs/mod-format.md](docs/mod-format.md#page-scripts)). A mod can list `scripts`, `.js`
  files that change what the game's window shows; such a mod declares `"format": 2` and may leave out `patches`.
  Page scripts are walled off from the game's code: each mod's run in an isolated world of their own, with the page's
  elements but not the game's objects or its functions for saves, settings, files and the Workshop. The loader runs
  each script in the page's top frame only, once per page load (at the start of every page load and once in the page
  already open), as the body of a function so its declarations stay private, and reports a script that throws while
  it starts as an amber warning (the game and its simulation are unaffected). The list shows which mods run a page
  script. Loader 0.3.0 lists a format-2 mod as needing a newer loader; format-1 mods load as before and their patched
  code is unchanged.

## 0.3.0 (2026-11-02)

First release as a standalone, mod-agnostic loader. Versions 0.1 and 0.2 shipped inside the Geoplanetical Balance
playtest package.

- Renamed to Geoplanetical Mod Loader (`GeoplaneticalModLoader.exe`). The package holds the loader with an empty
  `mods` folder; mods are downloaded separately. Authors can still build a pack with their mods included
  (`launcher/package.mjs --mods`).
- Mod format 1 documented ([docs/mod-format.md](docs/mod-format.md)), with new optional fields: `format`, `author`,
  `requires` (mods load after the mods they require; Play is refused with both names when one is off or missing).
  A patch's `finding` is now optional.
- Conflicts between mods name the earlier mod and patch whenever an edit fits the game's code but not the code an
  earlier mod left, including a removed anchor or a find made ambiguous. Overlapping patches within one mod are named
  as such.
- The author tools (`patcher/build.mjs`, `patcher/launch.mjs`, `tools/*`) work from the author's own workspace
  folder instead of this repository.
- The marker the loader places in patched workers is now `__gpModLoader` (was `__geobal`). The name patched code
  shows under in developer tools is `gpml/<bundle>`. Patched code is otherwise identical to 0.2.0's for the same
  mods, so saves carry over.
- Dedicated to the public domain under CC0 1.0 ([LICENSE](LICENSE)).
- Compatible with 0.2.0's `launcher-settings.json`, and an old and a new launcher still refuse to run at the same
  time.

## 0.2.0 (2026-10-30)

Windowed launcher with an on/off switch and a grouped changelog per mod (inside the Geoplanetical Balance
playtest package).

## 0.1.0 (2026-10-29)

Text-menu launcher and the runtime patcher (inside the Geoplanetical Balance playtest package).
