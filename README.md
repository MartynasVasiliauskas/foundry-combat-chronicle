# Combat Chronicle

A Foundry VTT module for **D&D 5e** that records a combat turn by turn and turns it into a summary written by Claude.

It logs:

- **Where it happened.** Scene name, size, lighting, scene notes, named places (map notes, labelled drawings, named regions), and a map picture with grid coordinates and token markers.
- **Movement.** Start and end square, distance, difficult-terrain cost, who they ended up next to.
- **Targeting.** Who targeted whom.
- **Actions.** Attacks (with the d20, advantage, AC and hit or miss), spells and abilities, damage and healing, saving throws, ability and skill checks, death saves, concentration.
- **Results.** HP before and after every change, linked to the roll that caused it. Conditions, concentration, downed and revived creatures, spell slots and limited-use abilities.
- **Extras.** Reactions and off-turn actions, key moments (first blood, crits, takedowns, broken concentration), a recap per round, final state, statistics, and your own notes.

At the end of the fight it creates a **journal entry** with four pages: a player-safe recap, the full GM log, a ready-to-paste prompt for Claude, and the raw JSON.

Written for Foundry VTT **v14 (build 367)** and dnd5e **5.3.3**. The pure logic has unit tests (`tests/`). The Foundry-facing code has not yet been run in a live world, so please report anything that behaves differently.

> **Server host / DM?** See the step-by-step [DM guide](DM-GUIDE.md) for installing, a test checklist and what to send back if something breaks.

## Install (for the GM / server host)

1. In Foundry, open **Add-on Modules > Install Module**.
2. Paste this into **Manifest URL** and press **Install**:

   ```
   https://github.com/MartynasVasiliauskas/foundry-combat-chronicle/releases/latest/download/module.json
   ```

3. Open your world, go to **Manage Modules**, tick **Combat Chronicle**, and save.

No server software, API key or account is needed. The module only runs in the browser of the **active GM**. Players do not need to do anything.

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
- Distances use the grid's measurement. Region names are only known while the GM has that scene open.
- A "hit" is worked out from the attack total against the target's AC at the time of the roll.
- HP changes are linked to the most recent matching damage roll. If that is unclear, the line says "(probably)" or "(no recorded cause)".
- Written against the dnd5e 5.3.3 source and the Foundry v14 API docs. Please report anything that behaves differently in your world through the issue tracker.

## Development

```bash
node tests/render.test.mjs
```

Releases: change `version` in `module.json`, commit, then push a tag such as `v0.1.1`. The workflow builds `module.zip` and publishes the release.

## Licence

MIT
