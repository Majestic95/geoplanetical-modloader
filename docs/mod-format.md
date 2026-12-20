# Mod format (formats 1 to 4)

A Geoplanetical Mod Loader mod is a folder with a `mod.json` manifest and the files it names:

- **Patch files** (format 1 and later): plain data that replaces exact pieces of the game's own code. The loader
  checks every replacement before the game starts.
- **Page scripts** (format 2): scripts that change what the game's window shows. They run walled off from the game's
  own code: they can read and change the page's elements, but not the game's objects, its saves or its files (see
  [Page scripts](#page-scripts)).
- **Wording changes** (format 3): patch files that correct the game's own English and French text, in its main-page
  bundle. They can change that text and nothing else (see [Wording changes](#wording-changes)).
- **Campaign rules and order choices** (format 4): choices for the player, declared as data in `mod.json`: a campaign
  setting on the game's new game and settings screens, or one extra choice on an order. The loader writes the code
  for them (see [Campaign rules and order choices](#campaign-rules-and-order-choices)).

Nothing in a mod runs on the player's computer outside the game. The loader is strict: an unknown field, a missing
field or a malformed value is an error that names the file, and the mod is listed as broken. A typo never silently
drops a change.

The reference implementation is [`patcher/mods.mjs`](../patcher/mods.mjs) (loading and validation),
[`patcher/patch-engine.mjs`](../patcher/patch-engine.mjs) (applying edits),
[`patcher/page-text.mjs`](../patcher/page-text.mjs) (the rule for wording changes) and
[`patcher/session.mjs`](../patcher/session.mjs) (delivering code to the game, running page scripts).

## Folder layout

```
mods/
  my-mod/                 any folder name; the id inside mod.json identifies the mod
    mod.json
    patches/
      first-change.json
      second-change.json
    page/
      labels.js           a page script (format 2)
```

Patch files and page scripts can sit anywhere inside the mod folder, including sub-folders. They cannot be outside it.

## Mods in Steam Workshop items

From loader 0.13.0 on, the loader also plays mods from the Steam Workshop items the player's own Steam account is
subscribed to. A mod in an item is the same mod folder, placed at the item's top level:

```
<Steam library>\steamapps\workshop\content\940230\<item id>\
  mod.json                the game's own entry for its mod menu (optional; the loader does not read it)
  thumbnail.jpg           the Workshop page's picture (optional)
  my-mod\                 a mod folder, exactly as in mods\ (any folder name)
    mod.json
    page\labels.js
```

- Each folder at the item's top level that holds a `mod.json` is a mod, read with the same strict checks as a folder in
  the loader's `mods` folder. One item can hold several mods. Nothing deeper is searched, and the item's own top-level
  `mod.json` (the game's mod menu entry, with `contentApi` and `tier`) is never read as a loader mod. The loader does
  not change the mods in an item: Steam keeps them up to date.
- An item holds at most 50 mods. A mod folder in it holds at most 5000 files and folders and 32 MB in all (about the
  limits of a mod added to the `mods` folder), and no links (symbolic links or junctions). Otherwise none of the item's mods is read,
  and the item or folder is listed with the reason.
- Which items: those Steam lists as installed and subscribed to by the account signed in to Steam now (Steam's own
  records: the `ActiveUser` it keeps in the registry and each library's `steamapps\workshop\appworkshop_940230.acf`).
  On a shared PC, another account's items are not read. When Steam is not running or nobody is signed in, no item is
  read and the loader's window says so.
- The same mod `id` in two places (the `mods` folder and an item, or two items) is a conflict: none of its copies
  plays, and each is listed with what to remove (delete the `mods` folder's copy, or unsubscribe from all but one
  item). A broken copy counts too when its `id` can be read, so an old copy never silently takes the place of the
  Workshop one, or the reverse.
- Everything else is the same as for a mod in the `mods` folder: `builds`, `requires` (a mod may require one from the
  other place), the on/off switch (by `id`), and the confirmation the loader asks before a mod that changes the
  simulation first plays.
- Programs (such as a multiplayer launcher) read the loader's `mods` folder themselves, so a Workshop mod plays when
  the loader starts the game itself, not through a program. While a mod switched on in the `mods` folder is also in an
  item, the loader does not start a program (the program would play the `mods` folder's copy).
- Older loaders do not read Workshop items. Say in the item's description which loader version it needs.

## mod.json

```json
{
  "id": "my-mod",
  "name": "My Mod",
  "version": "1.0.0",
  "description": "What the mod does, in a sentence or two.",
  "author": "Your name",
  "format": 1,
  "builds": ["26368058"],
  "requires": ["some-other-mod"],
  "patches": ["patches/first-change.json", "patches/second-change.json"],
  "changes": [
    "A plain sentence for players about one change.",
    { "group": "Economy", "items": ["Another change.", "And another."] }
  ]
}
```

A mod with only a page script (format 2):

```json
{
  "id": "my-labels",
  "name": "My Labels",
  "version": "1.0.0",
  "description": "Adds a label to each country on the map. Changes only what the screen shows.",
  "format": 2,
  "builds": ["26368058"],
  "scripts": ["page/labels.js"]
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Text (in quotes) of lower-case letters, digits and `-`, starting with a letter or digit, at most 64 characters. Unique among installed mods. A number such as `123`, or `null` or `true`, is not an id. |
| `name` | yes | Shown to players. |
| `version` | yes | Shown to players. Any non-empty text; [semantic versioning](https://semver.org) is recommended. |
| `description` | yes | Non-empty text. Shown to players under the mod's name in the loader's window (up to 300 characters; control and direction characters shown as spaces): a sentence or two on what the mod does. |
| `builds` | yes | The Steam build ids of the game this mod is made for, as strings of digits. The loader only applies a mod (its patches and its page scripts) to a game whose build is listed: its frozen game's build, or the live Steam game's (see below). |
| `patches` | yes, unless the mod has `scripts`, `campaignRules` or `orderChoices` | Non-empty list of patch file paths, relative to the mod folder. Applied in this order. A format-2 mod with `scripts`, or a format-4 mod with `campaignRules` or `orderChoices`, may leave it out. |
| `scripts` | no (format 2) | Non-empty list of at most 20 page script paths, relative to the mod folder, each listed once: `.js` files run in the game's window, in this order. A path is made of letters, digits, `_`, `.` and `-`, with `/` between folders, and each folder and file name starts with a letter, digit or `_` (`page/labels.js`). See [Page scripts](#page-scripts). A mod that uses it declares `"format": 2`. |
| `author` | no | Shown to players beside the mod's name. |
| `format` | no | The mod format the mod is written for: 1, 2, 3 or 4. Defaults to 1; a mod with `scripts` must say at least 2, a mod with a patch to `app.bundle.js` at least 3, and a mod with `campaignRules` or `orderChoices` 4. See [Format versions](#format-versions). |
| `campaignRules` | no (format 4) | Campaign settings the mod adds to the game's new game and settings screens. See [Campaign rules and order choices](#campaign-rules-and-order-choices). |
| `orderChoices` | no (format 4) | One extra choice on an order of the game. See [Campaign rules and order choices](#campaign-rules-and-order-choices). |
| `requires` | no | Ids (text) of mods that must be loaded with this one. They load before it. |
| `changes` | no | The changelog the launcher shows. Each entry is a sentence, or `{ "group": "Heading", "items": [sentences] }`. |

Which build: each loader release plays one **frozen** build of the game from the player's own copy of it, kept outside
the Steam library so that Steam updates do not change it (loaders 0.6.0 and 0.7.0: build `26403824`, game 1.0.8;
loader 0.8.0: build `26519199`, game 1.1.0; loaders 0.9.0 and 0.10.0: build `26734764`, game 1.1.5; loader 0.11.0:
build `27016717`, game 1.2.0; loaders 0.12.0 to 0.14.0: build `27215608`, game 1.2.3; loader 0.15.0: build
`27533061`, game 1.2.8). The loader shows it in its window. Make your mod for that build and list it in `builds`.
The player can also choose the live Steam game, whose build is in `steamapps/appmanifest_940230.acf` (`"buildid"`); a
mod plays on it only when that build is listed too. A Steam update therefore no longer stops a
mod: the mod is ported (see [authoring.md](authoring.md#when-the-game-updates)) when a loader release moves its frozen
build, and that build is added to `builds`. List more than one build only when every edit and every page script has
been checked against each of them.

## Patch files

```json
{
  "id": "first-change",
  "effect": "What this patch changes and why, for people reading the mod.",
  "bundle": "simulation-worker.bundle.js",
  "edits": [
    {
      "anchor": "stable text near the edit, such as an error message or event id",
      "find": "exact text of the game's code to replace",
      "replace": "the replacement text"
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Same rules as a mod id (text). Unique within the mod. |
| `effect` | yes | Non-empty text describing the change. |
| `bundle` | yes | The game code file the edits apply to: the name (text) of a file in the game's `renderer` folder that the loader can reach. That is a worker, named `*-worker.bundle.js` (lower-case letters, digits and `-`), such as `simulation-worker.bundle.js`; or, from format 3, `app.bundle.js`, for [wording changes](#wording-changes) only. Any other name, such as `i18n-bootstrap.bundle.js`, is refused when the mod is read: the loader could not deliver it. |
| `edits` | yes | Non-empty list of edits, applied in order. |
| `finding` | no | Your own reference for the patch (an issue number or a research note id), or `null`. |

### Edits

| Field | Required | Meaning |
|---|---|---|
| `find` | yes | Text that must occur **exactly once** in the bundle (as earlier edits left it). It is replaced by `replace`. |
| `replace` | yes | The replacement text. It may be empty. |
| `anchor` | yes | Text that must occur exactly once in the bundle and lie within `near` characters of `find`. |
| `near` | no | Positive whole number, default 2000. The largest distance in characters between `anchor` and `find`. |
| `determinismOk` | no | Text giving the reason a replacement may use something on the determinism list below. |

The game's code is minified: its function and variable names (`Fp`, `rjB`, ...) and the positions of everything
change with each game build. That is why an edit needs both `find` and `anchor`:

- `find` is the code you change. It must be unique, so it is usually a few dozen characters, not a single name.
- `anchor` pins the edit to the right place: a piece of text that does not change between builds, such as an error
  message, an event id or a config key, and that is close to the edit. If a game update moves or renames the code,
  either `find` or `anchor` stops matching, and the loader refuses the mod instead of patching the wrong function.

If anything does not match (`find` or `anchor` missing or repeated, or too far apart), the whole mod fails with a
message naming the mod, patch and edit. Nothing is half-applied.

## Wording changes

Format 3. A patch with `"bundle": "app.bundle.js"` corrects the game's own text. English and French are compiled into
that bundle, in two tables of `"key":"text"` entries (the other languages come from `locales/*.json`, which a mod
cannot change).

```json
{
  "id": "moon-note",
  "effect": "The Moon's power screen no longer says lunar power is coming soon.",
  "bundle": "app.bundle.js",
  "edits": [
    {
      "anchor": "\"enr.moon.note\":\"Lunar",
      "find": "will arrive with colonies. Found a colony on the Moon, then power it.",
      "replace": "needs a colony: found one on the Moon, then build its modules."
    }
  ]
}
```

**Why only wording.** `app.bundle.js` runs in the game's main page, beside the functions that write and delete saves.
Outside these tables, a string cannot be told apart from an internal id or a file name, so changing one could change how
the game behaves. The table entries already differ from language to language, so the game's logic does not rest on
them; the few that touch saves are among the entries the rule below keeps as they are.

**The rule.** The loader compares each edit's `find` and `replace` and looks at the part that differs. An edit is
refused, and the mod with it, unless:

- that part lies inside the quotes of one entry's text. So an edit cannot change code, a key or more than one entry,
  and cannot add an entry. `find` may reach beyond the quotes to be unique (`"enr.moon.note":"Lunar`), as long as
  what lies beyond them is unchanged.
- its key does not start with `saves.`, `settings.saves.`, `quit.`, `mods.`, `modal.` or `pause.`, and is not
  `menu.quit`. Those entries word the game's saves and save settings, quitting, pause menu, mods screens and confirmation
  buttons, and changed text there could talk a player into deleting something.
- the entry's new text is still plain quoted text, using only the escapes `\n \t \r \b \f \v \\ \" \' \` \xHH \uHHHH \u{H...}`,
  and `\0` when no digit follows it.
- the entry's new text, once its escapes are read, is at most 4096 characters and contains no `<`, no HTML entity (`&#`,
  `&name;`, or a bare `&lt`, `&gt`, `&quot` or `&amp`, in any letter case), no `&` that runs into a brace (`&{`, `&lt}`;
  `R&D` and `R&D {x}` are fine), no `${` and no `"`. The game writes table text into
  its HTML, and into attributes in double quotes, after expanding its own `{...}` syntax, which can complete a tag from
  a `<` anywhere in the text. Write "under" rather than `<`, and use typographic quotes (U+201C and U+201D) instead of
  `"`. An entry that holds any of these today can be edited only by taking them out.

Keep the entry's placeholders, such as `{name}`, as they are; the loader does not check them. Each language is its own
entry, so a fix to both is two edits. All the other edit rules apply as well, including the
[determinism](#determinism) check. The launcher's log names every entry a mod changes.

**When it runs.** The loader answers the page's request for the bundle with the changed text, so the original is
never run, on every page load. If the page has already loaded it when the loader attaches, the loader reloads the page
once, at the start of the session (and once more if the changed text then cannot be used); it never reloads a game it
re-attaches to.

**When it fails.** An edit that does not fit is an error like any other: the mod is refused with a message naming it,
and nothing is started until the player switches it off. If the changed text cannot be used once the game is running,
the page gets the game's original bundle instead, and the launcher shows an amber warning naming the reason: the game
and the simulation mods keep working, with the game's own text. In the rare case that the page cannot be reloaded for
this, the launcher reports a failure and asks the player to close the game.

**Saves and multiplayer.** A wording change touches no simulation code and nothing in a save. It is single-player like
any other patch. A multiplayer launcher that reads format 2 lists a format-3 mod as needing a newer launcher, so keep
wording in a mod of its own (with `requires`, if it depends on another) instead of raising your whole mod to format 3.

## Campaign rules and order choices

Format 4. A mod cannot add code to the game's main page (it runs beside the functions that write and delete saves), so
a choice for the player is declared as data in `mod.json`, and the loader writes the code for it, the same for every
mod. A mod that only declares these needs no patches:

```json
{
  "id": "my-mod-settings",
  "name": "My Mod: settings",
  "version": "1.0.0",
  "description": "Adds My Mod's building pace setting and a Normal/Fast choice when ordering public buildings.",
  "format": 4,
  "builds": ["27533061"],
  "requires": ["my-mod"],
  "campaignRules": [
    {
      "id": "mymodBuildPace",
      "choices": ["original", "standard", "rapid"],
      "default": "standard",
      "fixedAtStart": true,
      "name": { "en": "Building pace", "fr": "Rythme de construction" },
      "description": { "en": "How fast public buildings can go up.", "fr": "La vitesse des chantiers publics." },
      "choiceNames": {
        "original": { "en": "Original", "fr": "Original" },
        "standard": { "en": "Standard", "fr": "Standard" },
        "rapid": { "en": "Rapid", "fr": "Rapide" }
      }
    }
  ],
  "orderChoices": [
    {
      "order": "publicFacilities",
      "option": "mymodPace",
      "choices": ["normal", "fast"],
      "default": "normal",
      "name": { "en": "Pace", "fr": "Rythme" },
      "choiceNames": { "normal": { "en": "Normal", "fr": "Normal" }, "fast": { "en": "Fast", "fr": "Rapide" } },
      "onlyWhen": { "rule": "mymodBuildPace", "is": ["standard", "rapid"] }
    }
  ]
}
```

`campaignRules` lists 1 to 8 rules; `orderChoices` lists 1 or more choices, at most one per order.

**A campaign rule** joins the game's own gameplay rules: a row on the new game screen (setup) and in the settings,
drawn by the game like its own, chosen before a campaign starts, then fixed for that campaign. The game remembers the
player's last choice for the next new game and passes the rule to the simulation when the campaign starts; the
simulation saves it with the campaign.

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | The rule's id: a letter `a`-`z`, then 2 to 47 letters and digits (`mymodBuildPace`). Start it with a prefix of your mod's own, so no other mod and no later game version uses it; two mods switched on together that declare the same id are refused, and so is a name the game's window already uses anywhere in its code (its own rules and the player's own settings, such as `quality`, live beside these). |
| `choices` | yes | 2 to 8 values, each a letter `a`-`z` then up to 31 letters, digits, `_` or `-`, each listed once, and not `name` or `desc` (the rule's own text uses those). |
| `default` | yes | One of `choices`: what a campaign gets when nobody chose, or when it was saved before your mod added the rule. |
| `fixedAtStart` | yes | `true`. Only rules chosen before the start and fixed after it are supported. |
| `name`, `description` | yes | `{ "en": ..., "fr": ... }`: the row's name (at most 80 characters) and the text the game shows with it (at most 600). |
| `choiceNames` | yes | For each value in `choices`, `{ "en": ..., "fr": ... }` (at most 40 characters). |

An id, a value or an option may not be a name that every JavaScript object already has, such as `constructor` or
`toString`.

**The simulation must already have the rule.** The game's simulation refuses to start a campaign with a rule it does
not know, so the rule must also be added to the simulation's rules table by a patch, in this mod or one it requires.
Before the game starts, the loader looks for the rule in the simulation as the mods leave it and refuses the mods,
naming yours, unless it finds exactly this entry (here for the example above):

```
mymodBuildPace:Object.freeze({type:"choice",values:Object.freeze(["original","standard","rapid"]),defaultValue:"standard",startOnly:!0})
```

So a mod with rules plays only in the frozen game (the loader cannot change the simulation of the Steam game). Your
simulation patch reads the rule from the campaign's rules (`rules.mymodBuildPace` on the game's state in build 27533061).

**An order choice** adds one control (the game's own segmented buttons, with your `name` above it) to an order the loader
knows how to change. The loader's list, today: `publicFacilities`, the panel for ordering public buildings (schools,
hospitals, ...). The panel asks the simulation for a new price whenever the player changes the choice.

- The `default` sends nothing: the quote and the order are exactly the game's own.
- Any other value is sent twice, as the game sends its own: in the price request, as the option named by `option`
  (`{ ..., "mymodPace": "fast" }`), and in the order itself, as its one extra argument after the game's own
  (`startPublicFacilityProgram(facilityId, units, provinceKeys, orderKey, "fast")`). The order sends the value the price
  shown was asked with. Your simulation patch reads both; for anything else it should act as the game does. The loader checks that the
  simulation has a declared rule, but not that it reads an order's option: if the patch that reads it is missing, the
  control shows and changes nothing.
- One choice per order, among all mods switched on: two mods with a choice on the same order are refused, naming both. The loader does not tie a rule or a choice to the mod whose simulation patch acts on it: keep your
  companion's ids and option under your own prefix.
- The panel reads the campaign's rules from the simulation when it opens, for `onlyWhen`; until then, or if they cannot
  be read, the control is hidden. Hidden, the order is the game's own.

| Field | Required | Meaning |
|---|---|---|
| `order` | yes | The order, from the loader's list: `publicFacilities`. |
| `option` | yes | The name of the option in the price request: a letter `a`-`z` then 1 to 31 letters and digits, and not a name the game's own request uses (`quoteOnly`, `facilityId`, `units`, `provinceKeys`, `countryKey`, `time`). |
| `choices` | yes | As for a rule: 2 to 8 values, each listed once. |
| `default` | yes | One of `choices`: the choice that sends the game's own order. |
| `name` | yes | `{ "en": ..., "fr": ... }`: the heading above the control (at most 80 characters). |
| `choiceNames` | yes | As for a rule. |
| `onlyWhen` | no | `{ "rule": <id>, "is": [values] }`: show the control only in campaigns where the campaign rule `rule`, declared by a mod switched on, has one of the values in `is` (a non-empty list of that rule's values, each once). |

Fields not in these tables are refused, like everywhere in the format.

**Text.** English and French are required; the game's other languages show the English. The loader adds the text to
the game's own English and French tables, under keys it makes from your ids (`settings.gameplay.<id>.name`, `.desc`
and `.<value>`; for an order choice, `gpml.order.<order>.<option>` and `.<value>`). The rules for
[wording changes](#wording-changes) apply to every text, and also: no `{` or `}`, no control, invisible or direction characters and no line
breaks. A key the game already has is refused, so a mod never replaces the game's own text this way.

**Saves.** The simulation saves the rule with the campaign. A campaign saved before your mod added the rule gets its
`default` when loaded. A campaign saved with it loads without your mod: the game drops a rule it does not know. The
game also keeps the player's last choice in its own settings; without your mod that entry is never read.

**Multiplayer.** In multiplayer every copy of the simulation must apply the same rules: the host's campaign carries
them to the other players, so every player must play the mod that adds the rule to the simulation. An order choice
travels inside the game's own command, so every copy applies it with the order. A multiplayer launcher that reads
format 3 or lower lists a format-4 mod as needing a newer launcher and plays the other mods. So put these fields in a
mod of their own (a companion with `requires` naming your mod, as in the example) instead of raising your whole mod to
format 4: multiplayer players then still get your mod, with every rule at its default.

**When it fails.** Each place in the game's code that the loader changes must be found exactly once. On a game
version where one is not, the mods with these fields are refused with a message saying so, and nothing is started.

## Page scripts

Format 2. A page script changes what the game's window shows: a label, a description, a tooltip the game does not
have. It is a `.js` file of UTF-8 text, at most 2 MB (and at most 4 MB for all of a mod's scripts together), written
as a classic script (no `import` or `export`).

**What it can reach.** The page's elements (the DOM), and nothing of the game's code. Each mod's page scripts run in
an isolated world of their own: they share the page's elements with the game, but not its JavaScript. A page script
cannot see or call the game's objects or functions, including the game's own functions for saves, settings, files and
the Workshop, and the game's code cannot see it. Scripts of other mods are walled off the same way. So a page script
can read what the page shows and add or change elements, but it cannot change the simulation, saves or settings.
A script that needs something only the game's code knows (its data) has to read it from the page's elements instead;
for the game's language, see **The game's language** below.

**Where it runs.** In the game's main page (`renderer/index.html`), in its top frame only. Never in the simulation or
any other worker, and never in a frame inside the page.

**When it runs.** At the start of every page load, and once in the page already open when the loader starts serving
the game. At the start of a page load the page's own code has not run yet and `document.body` may not exist: wait for
what you need (`DOMContentLoaded`, a `MutationObserver` for the game's elements). The loader runs each script at most
once per page load. The game changes screens inside one page load too, without running the script again: watch the
page's elements for the ones you need rather than looking for them once.

**How it runs.** As the body of a function, called with `this` set to the global object of its world. Top-level
`var`, `let`, `const` and function declarations stay private to the script; to share something between your mod's
scripts, set a property on `window` named with your mod id (it is visible only to your mod's scripts). `"use strict"`
at the top works, and `return` at the top level ends the script.

**Order.** In `scripts` order, and the mods in load order (see below), so a mod's scripts run after those of the mods
it `requires`.

**When it fails.** A script that throws while it starts is reported in the launcher as a page script that failed
(amber), and its error is in the game's developer tools console. An error later, in a callback the script set up, is
only in the console. The game and its simulation keep running with the mods' patches; only what the failed script
would have shown is missing.

**Checked when the mod is read.** The loader reads every script and lists the mod as broken if a script is missing,
is not a `.js` file, is not UTF-8 text, is over the size limits, has a path that does not follow the rules above, is
listed twice (also in another letter case), lies outside the mod folder (also through a link), or does not parse as
the body of a function (where `return` at the top level is allowed and `import`, `export` and top-level `await` are
not). The loader parses scripts; it never runs them itself.

**The game's language.** The game writes its language into the page: `<html lang="...">`, that is
`document.documentElement.lang`. It sets it when its main code starts (after its language files have loaded, usually
after `DOMContentLoaded`) and again whenever the player changes the language in its settings (the page is not
reloaded). The codes are the game's own: `en`, `fr`, `de`, `es`, `it`, `pt-BR`, `nl`,
`pl`, `cs`, `hu`, `uk`, `ru`, `tr`, `id`, `zh-Hans`, `ja`, `ko` and `th` (builds 26368058 and 26391432). Before the
game's code has run, the attribute holds the page's default, `en`, so the first read can be `en` for a player of
another language, and the game also sets the attribute to the value it already has. A script started at the beginning
of a page load must wait for the page's root element, then read the language and watch it, redrawing its text each
time (it may be told the same code twice):

```js
const showLanguage = code => { /* replace (do not add to) your text, in `code` */ };
const start = () => {
  const read = () => showLanguage(document.documentElement.lang);
  read();
  new MutationObserver(read).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
};
if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
```

This is the game's behaviour, not a promise of the loader: check it on each game build, as for any element you use.
Another mod's script could change the attribute too (all scripts share the page's elements); a mod should never
write it. A mod that adds text only to the game's own screens (a panel, a tooltip) draws once those screens exist,
and by then the game has set its language.

**What the loader cannot check, and you must keep to.**
- Add or change only what the screen shows, with elements of your own where you can.
- No code from elsewhere: no network requests for code, no `eval` or `new Function`.
- Keep working when the game redraws: the game replaces its own elements often.
- Check the script on each game build before adding the build to `builds`: an update can rename or remove the elements
  it uses.

The launcher shows players which mods run a page script. The determinism list below does not apply to page scripts:
they run outside the simulation, and timers and page state are what they are for.

## Where the code runs

The format is the same for every bundle; where the patched code runs depends on the game version.

- **In the game's window:** `app.bundle.js` and the workers the page starts (from game 1.1.0 on,
  `city-lights-worker.bundle.js`; up to game 1.0.8, every worker, the simulation included). The loader serves the
  patched code through the game's debugging port, in memory, and checks in each worker that the patched code is the
  one answering.
- **Outside the game's window:** from game 1.0.9 on, the game keeps the simulation and its helper workers
  (`simulation-worker.bundle.js`, `world-market-worker.bundle.js`, `war-theatre-worker.bundle.js`,
  `save-codec-worker.bundle.js` from game 1.1.0 on) beside its archive, in `resources\app.asar.unpacked`, and
  runs them in a Node process of its own. The loader finds them by the archive's index, not by name. It writes the
  patched code into its frozen game's folder just before the game starts and puts the original back once the game has
  closed; it never writes the Steam game's files. So:
  - a patch to such a bundle plays only in the frozen game; on the live Steam game the loader refuses the mod at Play,
    with a message saying so;
  - the code runs with Node's access to the player's PC (`require`, files, other programs), like any program. The loader
    tells players so beside the mod. Keep your edits to the game's logic and numbers: no `require`, `process`, `import(`,
    file or network access. The loader refuses an edit (to any bundle but `app.bundle.js`) that adds `require(`,
    `process.` or `process[`, `import(`, `eval(`, `Function(`, `module.`, `module[`, `exports.` or `exports[`, `__dirname` or `__filename` near
    it (also as `?.` calls, tagged templates, spreads such as `...process`, or through `globalThis.`/`global.`/`self.`/`window.`; a property
    of the same name, such as the game's own `l.exports[n]`, is not one), whatever `determinismOk` says. That is a check against mistakes, not a sandbox: code can reach the same things
    in disguise. The player confirms such a mod before it first plays, and again whenever its version or its patches
    change;
  - the patched text is built exactly as for the window (the same edits, the same marker); the loader adds one short
    line before and after it that appends a note to its own folder when Node loads the file. A bundle that left no note
    did not start in that session (the save codec, for example, starts with the first save). One that started but never
    finished loading threw while loading, and one whose thread ended with an error later (from game 1.1.0 on, the
    simulation finishes starting after an `await`) stopped while the game ran; the window then shows a red warning.
    Since the file is the loader's, the game's own code cannot answer in its place.

## Determinism

Geoplanetical's simulation is deterministic: the same start and the same steps give the same world, and saves and
multiplayer depend on that. Replacement text runs inside that simulation, so the loader rejects an edit that adds
any of these near the edit (in wording changes too, where text such as `window.` needs `determinismOk`):

- wall-clock time (`Date.now()`, `new Date()`, `performance.now()`)
- `Math.random()`, `crypto.getRandomValues`, `crypto.randomUUID`
- page, window or browser state (`document.`, `window.`, `localStorage.`, `sessionStorage.`, `navigator.`)
- locale formatting (`toLocaleString` and similar, `Intl.`)
- timers (`setTimeout`, `setInterval`, `requestAnimationFrame`)

If such an edit provably never feeds the simulation's state (for example display-only text), set `determinismOk` to
the reason. The check also catches a forbidden call assembled from the surrounding code, such as changing `max` to
`random` inside `Math.max(`.

Keep any state your mod adds under names that cannot collide with the game's or another mod's, for example a prefix
from your mod id. State the game saves (fields on its own objects) ends up in saves, and a save made with your mod
then needs your mod to load correctly.

## Load order, requirements and conflicts

Mods load one after another, and each edit applies to the code as the mods before it left it:

1. A mod loads after every mod it `requires`.
2. Otherwise mods load by id, or in the order given with `--mod` to the command-line tools.
3. Within a mod, patches apply in `patches` order and edits in `edits` order; page scripts run in `scripts` order.

If a mod in `requires` is not switched on, is not installed, or is not made for the installed game build, the
launcher names it and starts nothing. Requirements that form a circle are an error.

Two mods **conflict** when an edit of the later one fits the game's own code but no longer fits after an earlier
mod's edits (the earlier mod replaced the text it looks for, its anchor, or made its text appear twice). The
launcher names both mods and the earlier patch and starts nothing, and the player switches one off. Mods that edit
different code, or that leave each other's `find` and `anchor` text intact, load together. The same check names
the earlier patch when two patches of one mod overlap. Page scripts are not checked against each other: two mods'
scripts that change the same element of the page are for their authors to sort out.

## Format versions

The loader reads formats 1 to 4. The format number rises only when a change would be misread by an older loader (a
new field, or a field whose meaning changes). A mod that uses only format-1 fields does not need a `format` field.

- **Format 1** (loader 0.3.0): patches, with `format`, `author` and `requires`.
- **Format 2** (loader 0.4.0): adds `scripts`, and lets a mod with scripts leave out `patches`. A mod that uses them
  declares `"format": 2`.
- **Format 3** (loader 0.7.0): adds [wording changes](#wording-changes), patches to `app.bundle.js`. A mod that has one
  declares `"format": 3`. Older loaders accepted such a patch and then silently did not deliver it.
- **Format 4** (loader 0.14.0): adds [campaign rules and order choices](#campaign-rules-and-order-choices)
  (`campaignRules`, `orderChoices`), and lets a mod with either leave out `patches`. A mod that uses them declares
  `"format": 4`.

A mod that declares a format higher than the loader reads is listed as needing a newer loader: loader 0.3.0 lists a
format-2 mod that way. It is never half-loaded, and the format is checked before any other field. Loaders older than
0.3.0 do not know `format`, `author` or `requires` and require `finding` in every patch, so they list a mod that uses
those fields or omits `finding` as broken.

## Checklist before you release

- [ ] `builds` lists exactly the builds you tested against.
- [ ] Every `anchor` is stable text (not a minified name) and unique.
- [ ] `node <loader>/patcher/build.mjs` builds your mod without errors (it also reads and checks the page scripts).
- [ ] You played a new game with the mod, saved, quit, and reloaded the save through the loader.
- [ ] Page scripts: they keep working when you change screens, return to the menu and start
      another game.
- [ ] Wording changes: you read the new text in the game, in each language you changed.
- [ ] `changes` tells players what changed in plain words.
