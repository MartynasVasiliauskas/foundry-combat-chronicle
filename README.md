# Combat Chronicle

A Foundry VTT module for **D&D 5e** that records a combat turn by turn and turns it into a summary written by Claude.

It logs:

- **Where it happened.** Scene name, size, lighting, scene notes, named places (map notes, labelled drawings, named regions), and a map picture with grid coordinates and token markers.
- **Movement.** Start and end square, distance, difficult-terrain cost, who they ended up next to.
- **Targeting.** Who targeted whom, including players.
- **Actions.** Attacks (with the d20, advantage, AC and hit or miss), spells and abilities, damage and healing, saving throws, ability and skill checks, death saves, concentration.
- **Results.** HP before and after every change, linked to the roll that caused it. Conditions, concentration, downed and revived creatures, spell slots and limited-use abilities.
- **Extras.** Reactions and off-turn actions, key moments (first blood, crits, takedowns, broken concentration), a recap per round, final state, statistics, and your own notes.

At the end of the fight it creates a **journal entry** with four pages: a player-safe recap, the full GM log, a ready-to-paste prompt for Claude, and the raw JSON.

Written for Foundry VTT **v14 (build 367)** and dnd5e **5.3.3**. The pure logic has unit tests (`tests/`). The Foundry-facing code has not yet been run in a live world, so please report anything that behaves differently.

## For the DM / server host

You do **not** need any server software, API key or account. Players do not install anything.

### 1. Install

1. On the Foundry **setup screen** (the world list), open **Add-on Modules** and press **Install Module**.
2. Paste this into the **Manifest URL** box and press **Install**:

   ```
   https://github.com/MartynasVasiliauskas/foundry-combat-chronicle/releases/latest/download/module.json
   ```

3. Launch your world, open **Settings > Manage Modules**, tick **Combat Chronicle**, and press **Save Module Settings**. The world reloads.

If your host has its own module installer, the same Manifest URL works there.

**To update:** on the setup screen, press **Update** next to Combat Chronicle, then reload the world.

**To switch it off:** untick it in Manage Modules. The module leaves your world data alone, apart from the journal entries and map pictures it created under `worlds/<world>/combat-chronicle/`.

### 2. First-time check (5 minutes)

1. Leave the module settings at their defaults.
2. If you want map pictures, make sure the GM account can upload files (Foundry's *Upload New Files* permission). Everything else works without it.
3. Create a combat on any scene with at least one player token and one monster, roll initiative, and start it.
4. A **Combat Chronicle** button should appear at the top of the Combat Tracker. Open it. The Timeline tab should list the turns as they happen.

The module records only from the **active GM's** browser. Keep a GM logged in during the fight.

### 3. Test checklist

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

### 4. If something goes wrong

1. Turn on **Debug logging** in the module settings.
2. Open the browser console (press **F12**, then the **Console** tab) on the GM's browser.
3. Repeat the action and copy any red lines that mention `combat-chronicle`.
4. Open an issue at https://github.com/MartynasVasiliauskas/foundry-combat-chronicle/issues, or send the lines to Martynas. Include what you did, what you expected, the exact error text, your Foundry and dnd5e versions (Settings sidebar, bottom), and any other active modules if it looks like a clash.

## Use

1. Start a combat as usual. Recording begins automatically (you can turn this off in the settings).
2. Open the **Combat Chronicle** button at the top of the Combat Tracker to watch the timeline, remove or reword events, star highlights, add notes, or take a map snapshot.
3. When the fight is over, press **Finish & save journal** (or just end the combat). A journal entry appears in the **Combat Chronicle** folder.
4. Open the **Claude prompt** tab (or the journal's "Claude prompt" page), press **Copy**, and paste it into Claude. Attach the map picture(s) listed there.

### Getting the summary from Claude

- **Easiest (free with a Claude plan):** paste the prompt into a chat or a Claude Project, and attach the map picture.
- **Claude Desktop with the Foundry MCP Bridge:** Claude can read the journal entry directly from Foundry.
- Long fights are split between rounds into several parts. Paste them in order.

## Privacy

Players and Claude get the **shared** version, not the GM log:

- Hidden tokens appear as "Unseen creature 1", and their private actions are left out. Turn on *Include hidden creatures* to change this.
- Whispered and blind GM rolls are left out.
- Enemy HP is shown as unhurt, wounded, bloodied or down, unless you turn on *Show exact enemy HP*.
- Name a map note, drawing or region starting with `_` or `!` (for example `_Secret Lever`) to keep it out of the shared version.
- The journal entry is **GM-only** by default. Share the "Player recap" page yourself if you want players to read it.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Record every combat automatically | on | Start a log when a combat is created |
| Save map pictures | on | Saves PNGs to `worlds/<world>/combat-chronicle/`. Needs upload permission |
| Include hidden creatures | off | Reveal hidden tokens in shared output |
| Show exact enemy HP | off | Otherwise only a state is shown |
| Campaign context | empty | Added to every prompt |
| Summary style | short text | Tells Claude how to write |
| Maximum characters per part | 60,000 | Splits long fights |

## Known limits

- Recording happens only while a GM is logged in. If the GM closes the world mid-fight, the log resumes when it reopens.
- The log is saved in a world setting while a fight is running.
- Distances use the grid's measurement. Region names are only known while the GM has that scene open.
- A "hit" is worked out from the attack total against the target's AC at the time of the roll.
- HP changes are linked to the most recent matching damage roll. If that is unclear, the line says "(probably)" or "(no recorded cause)".
- Written against the dnd5e 5.3.3 source and the Foundry v14 API docs, and not yet run in a live world, so expect small bugs.

## Development

```bash
node tests/render.test.mjs
```

Releases: change `version` in `module.json`, commit, then push a tag such as `v0.1.2`. The workflow builds `module.zip` and publishes the release.

## Licence

MIT
