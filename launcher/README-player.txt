GEOPLANETICAL MOD LOADER
========================

The Geoplanetical Mod Loader starts Geoplanetical with the mods you choose. Each mod has a switch; the mods you
switch on are applied to the game's code when the game starts. Your Steam game's files are never changed.
Single player only.


WHAT YOU NEED
-------------
- Windows, Steam, and Geoplanetical bought on Steam.
- About 5 GB of free space for the frozen game (below), on the drive of your Windows user folder (usually C:,
  where %LOCALAPPDATA% is). To download it with Steam, about 4 GB more on Steam's drive (so about 9 GB if Steam
  is on that same drive); Steam's download is removed once copied.


THE FROZEN GAME
---------------
Steam updates Geoplanetical often, and every update used to stop the mods until their authors caught up.
So the loader plays one version of the game (shown in its window), from its own copy of it, which Steam
never updates: the frozen game. Your mods are made for that version. The first time you start the loader,
it offers to set it up, and does nothing before you say yes:
- "Yes, get it with Steam": the loader opens Steam's console and copies a command; click the box at the
  very bottom of the console, press Ctrl+V, then Enter. Steam downloads that version of the game (from
  your own account), and the loader copies it into its folder when Steam is done. The window shows each
  step as it happens.
- "I already have game ...": copy it from your Steam game while that is the same version, or from a
  folder holding a copy of that version. Steam may offer that version for your Steam game: right-click
  Geoplanetical in Steam, Properties, then Betas (called Game Versions & Betas in newer Steam).
The loader checks every copy before it uses it. It lives in
%LOCALAPPDATA%\GeoplaneticalModLauncher\game. When a new loader version plays a newer game version, the
window offers to get it the same way; the new copy replaces the old one. "Settings", then "Get it" (or
"Run setup again") brings the setup back any time.
In "Settings" you can also choose the Steam game instead: then the loader starts your normal Steam game,
and a mod plays only if it is made for that game's current version.


INSTALLING MODS
---------------
1. Unzip this folder anywhere (for example your Desktop). Keep the files together.
2. Download each mod's .zip file from its author's page (on GitHub: the mod's "Releases" page, under
   "Assets"). You do not need to unzip it.
3. Start GeoplaneticalModLoader.exe and drag each mod's .zip file (or its unzipped folder) from your
   Downloads folder onto the loader's window, or click "Add mods..." and choose the zip. You can drop several
   at once. The loader checks each mod before adding it and puts it in the "mods" folder here. Adding a new
   version of a mod replaces the old one (which goes to the Recycle Bin); its switch stays as you left it.
   You can also unzip a mod into the "mods" folder yourself (see mods\README.txt) and click "Refresh".
4. Mods on the Steam Workshop: subscribe to the mod's Workshop item in Steam. The loader lists it by itself,
   marked "Steam Workshop", while Steam is running and signed in to your account (click "Refresh" if the
   loader was already open). Steam keeps it up to date; to remove it, unsubscribe. Keep only one copy of a
   mod: if the same mod is also in the "mods" folder, neither copy plays until you delete one. A Workshop
   mod plays when the loader starts the game itself, not through a program such as a multiplayer launcher.


PLAYING
-------
1. Double-click GeoplaneticalModLoader.exe.
   Windows may warn that the program is from an unknown publisher (it is not code-signed). Choose
   "More info" and then "Run anyway". Some antivirus programs may ask too.
2. The loader opens in its own window. It shows your game and the mods it found, with what each does
   ("Details" lists every change). Use the switch beside a mod to turn it on or off, then click "Play".
3. The game starts (the frozen game needs Steam running and signed in). You can minimise the loader
   window while you play. If you close it, the loader keeps the mods active in the background and closes
   itself after you quit the game; leave it open to see its end-of-session report. If the window ever
   shows a red warning during play, the mods are not active: quit the game without saving and send the
   mod's author launcher.log.
4. When the game closes, the window says how the session went and is ready again: change the mods if you
   like and click "Play again".
   "Details (log)" and "Settings", "Open log" show what it did; "Quit" closes it (do not quit while the
   game is running).

What the loader does: it reads the game's own code, applies the mods' changes as the game starts (in
memory, or for the simulation in the frozen game's folder: see below), and starts the game. Without
the loader the game is the normal game, and starting it from Steam as usual plays your normal Steam
game without mods.


MODS THAT CHANGE THE SIMULATION
-------------------------------
From game 1.0.9 on, the game runs its simulation (economy, politics, war) in a background process of its
own, outside the game's window. A mod that changes it is written into the frozen game's folder while you
play, and the loader puts the game's own file back when the game closes (or, if the PC or the loader
stopped first, the next time the loader opens). So:
- Such a mod plays only in the frozen game, never in your Steam game. The window says so beside the mod.
- Its code runs inside the game with the same access to your PC as any program you install. Use only
  mods from authors you trust. The first time you play such a mod, and again whenever its version or its
  code changes, the loader asks you to confirm it.
- A program you start from the loader (below) gets such mods written into the frozen game the same way;
  the loader keeps its window open in a session until the program and the game have closed, then puts
  the game's own file back.


PLAYING THROUGH ANOTHER PROGRAM (FOR EXAMPLE MULTIPLAYER)
--------------------------------------------------------
Some programs, such as a multiplayer launcher, start the game with the mods switched on in this loader.
1. Download the program's .zip file and drop it onto the loader's window, like a mod. The loader puts it
   in the "programs" folder here and lists it with the mods, marked "Program". (A pack may already have it
   there.)
2. Switch it on in the list (one program at a time), and switch on the mods you want. The big button now
   reads "Play with <the program's name>".
3. Click it. The program opens its own window and starts the game; follow what it says there. The loader
   does not start the game itself.
Add only programs you trust: unlike a mod, a program can do anything on your PC. Before a program first
starts, and again whenever it changes (a new version), the loader shows its full path and asks you to
confirm it. To remove such a program, delete its folder in "programs" ("Settings", "Open programs folder").
A program that came without a program.json can still be added: "Settings", "Programs", "Add program..."
and choose its .exe file; "Remove" there takes it off the list (it does not delete the program).


SAVES
-----
- The frozen game keeps its own saves, apart from your Steam game's. The first time you play it, your
  Steam saves are copied into it; after that the two save lists are separate. Steam Cloud does NOT back
  up the frozen game's saves: "Settings", "Open its saves" shows where they are
  (%LOCALAPPDATA%\GeoplaneticalModLauncher\game-data\saves), if you want to back them up yourself. The
  game keeps a campaign's older autosaves in the autosaves-local folder beside it.
- When a loader release moves the frozen game to a new game version, the loader no longer starts the old
  version, and games saved in it may not work in the new one: they stay in the save list but may not load,
  or may not play correctly (the same goes for older Steam saves copied in the first time). Loader 0.15.0
  moves to game 1.2.7: games saved in 1.2.0 to 1.2.6 show the game's own warning that they might be
  incompatible, and saves from game 1.1.5 or earlier are not supported there. Keep playing those games
  with your current loader until you are ready to leave them, then update.
- Steam Cloud syncs your Steam game's saves (in game 1.2.7: your own saves, and the latest autosave of
  each campaign). When you try a new mod, start a new game and save it under a new name so you do not
  overwrite a campaign you care about.
- A save made with mods needs the same mods to load correctly: load it through the loader with the
  same mods switched on.


WHEN SOMETHING GOES WRONG
-------------------------
- "Steam could not download the game": Steam started the frozen game's download and gave up. Try again;
  if it fails again, close Steam completely (Steam menu, Exit), start it and try once more.
- A mod listed as broken: its files are damaged or incomplete, or it needs a newer loader. The list
  says which. Download the mod again, or update the loader.
- Two mods that change the same part of the game cannot run together; the loader names both and
  starts nothing. Switch one of them off.
- An amber warning while you play: a mod's page script (a script some mods run in the game's window)
  failed, or a mod's wording change or added choices are not active (the game shows its own text and
  settings). The game runs with the mods, but what that mod shows on screen may be missing.
- A mod that adds campaign settings needs the mod that makes them work in the game's simulation; the
  loader names it if it is missing. Such mods play in the frozen game only.
- Report a problem with a mod to its author, with launcher.log from this folder, the game date and
  the country you play, and the save file if you can.


IF THE GAME IS NOT FOUND OR MOVES
---------------------------------
(This is about the live Steam game.) The loader finds it through Steam. If it cannot, "Settings" asks
for the game folder (type it or click "Browse...") and remembers it in launcher-settings.json. If you
later move or reinstall the game, delete launcher-settings.json and start the loader again. While Steam
is updating the game, the loader waits for the update to finish.


UPDATING THE LOADER
-------------------
Unzip the new version over this folder. Your mods and launcher-settings.json stay.
If the new version moves the frozen game to a new game version, read SAVES above first: your games saved
in the old version may not work in the new one.


REMOVING IT
-----------
Delete this folder, and %LOCALAPPDATA%\GeoplaneticalModLauncher (the frozen game, its saves and the
window's settings): back up the saves in its game-data\saves and game-data\autosaves-local folders
first if you want to keep them.
Nothing else was installed or changed. Saves you made with mods in the live Steam game stay in your
normal save list; load them only through the loader.
