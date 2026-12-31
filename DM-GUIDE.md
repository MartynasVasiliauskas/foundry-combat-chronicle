# Combat Chronicle: guide for the DM / server host

This guide is for the person who runs the Foundry server. It covers loading the module, a first test, and what to send back if something breaks.

You need: Foundry VTT **v14 (build 367)** and the **dnd5e 5.3.3** system. You do **not** need any server software, API key or account. Players do not install anything.

## 1. Load the module

1. Open the Foundry **setup screen** (the world list, before entering a world).
2. Go to **Add-on Modules** and press **Install Module**.
3. Paste this into the **Manifest URL** box at the bottom:

   ```
   https://github.com/MartynasVasiliauskas/foundry-combat-chronicle/releases/latest/download/module.json
   ```

4. Press **Install**. Foundry downloads it and shows "Combat Chronicle" in the module list.
5. Launch your world, open **Settings > Manage Modules**, tick **Combat Chronicle**, and press **Save Module Settings**. The world reloads.

If you host Foundry through a service that has its own module installer, the same Manifest URL works there.

**To update later:** on the setup screen, open **Add-on Modules** and press **Update** next to Combat Chronicle. Reload the world afterwards.

## 2. First-time check (5 minutes)

1. Open **Settings > Configure Settings > Module Settings > Combat Chronicle** and leave the defaults.
2. Make sure the GM account is allowed to upload files (Foundry's *Permissions* setting for "Upload New Files"). It is needed for map pictures only. Everything else works without it.
3. Create a combat on any scene with at least one player token and one monster, roll initiative, and start it.
4. A **Combat Chronicle** button should appear at the top of the Combat Tracker. Open it. The Timeline tab should list the turns as they happen.

The module records only from the **active GM's** browser. Keep a GM logged in during the fight.

## 3. During and after a fight

- Play as normal. Moving, targeting, attacks, damage, saves, conditions and spell slots are logged automatically.
- In the panel you can pause, add a note, star a highlight, reword or delete an event, or take a map snapshot.
- When the fight ends, press **Finish & save journal** (or just end the combat). A **Combat Chronicle** journal folder gets a new entry with four pages:
  - **Player recap (safe to share)**
  - **GM full log**
  - **Claude prompt**
  - **Raw data (JSON)**
- The journal is GM-only by default. Share the recap page with players yourself if you want to.

## 4. Keeping secrets out

- Hidden tokens appear as "Unseen creature 1" in the shared recap and the Claude prompt.
- Whispered and blind rolls are left out of shared output.
- Enemy HP shows only as unhurt, wounded, bloodied or down.
- Start a map note, drawing or region name with `_` or `!` (for example `_Secret Lever`) to keep that location out of the shared version.

## 5. Test checklist

Please try these and note what works:

- [ ] The module installs from the Manifest URL and enables without errors.
- [ ] The Combat Chronicle button appears in the Combat Tracker.
- [ ] A new combat appears in the panel and records turn headers.
- [ ] A **player's** targeting appears in the log (this needs a player logged in).
- [ ] Movement shows start square, end square and distance.
- [ ] An attack shows the roll, the target's AC and hit or miss.
- [ ] A damage roll is followed by an HP change that names its cause.
- [ ] A saving throw or check shows the total, and the DC when there is one.
- [ ] A condition or concentration start and end is logged.
- [ ] **Finish & save journal** creates the journal entry with its four pages.
- [ ] The Player view tab shows no hidden creature names and no `_` locations.
- [ ] The Claude prompt copies and can be pasted into Claude.
- [ ] A map picture is saved (needs upload permission).

## 6. If something goes wrong

1. Turn on **Debug logging** in the module settings.
2. Open the browser console (press **F12**, then the **Console** tab) on the GM's browser.
3. Repeat the action. Copy any red lines that mention `combat-chronicle`.
4. Open an issue at https://github.com/MartynasVasiliauskas/foundry-combat-chronicle/issues, or send the lines to Martynas. Include:
   - what you did and what you expected
   - the exact error text
   - your Foundry version and dnd5e version (Settings sidebar, bottom)
   - the list of other active modules, if the problem looks like a clash

**To switch the module off quickly:** untick it in Manage Modules. Your world and its data are not changed by the module, apart from the journal entries and map pictures it created under `worlds/<world>/combat-chronicle/`.

## 7. Known limits in this first version

- It was written against the Foundry v14 and dnd5e 5.3.3 documentation and source, and has not yet been run in a live world, so expect to find small bugs.
- The log is saved in a world setting while a fight is running. If you close the world mid-fight, it resumes on reload.
- Hits are worked out from the attack total against the target's AC at the time of the roll.
- HP changes are linked to the most recent matching damage roll. If unclear, the line says "(probably)" or "(no recorded cause)".
