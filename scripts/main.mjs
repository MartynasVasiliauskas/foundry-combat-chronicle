/**
 * Combat Chronicle: entry point. Registers settings, wires the recorder, adds the GM buttons.
 */
import { MODULE_ID, SETTINGS } from "./constants.mjs";
import * as R from "./recorder.mjs";
import { openPanel } from "./panel.mjs";
import { promptParts, shareMarkdown, gmMarkdown } from "./journal.mjs";

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MODULE_ID, key, { scope: "world", config: true, ...data });

  reg(SETTINGS.AUTO_START, { name: "Record every combat automatically", hint: "When off, press Start recording in the Combat Chronicle panel.", type: Boolean, default: true });
  reg(SETTINGS.SNAPSHOTS, { name: "Save map pictures", hint: "Saves a picture of the map (with grid coordinates and token markers) at the start and end of the fight, for Claude. Needs permission to upload files.", type: Boolean, default: true });
  reg(SETTINGS.INCLUDE_HIDDEN, { name: "Include hidden creatures in shared output", hint: "Off (recommended): hidden tokens appear as \"Unseen creature N\" and their private actions are left out of the player recap and the Claude prompt.", type: Boolean, default: false });
  reg(SETTINGS.REVEAL_ENEMY_HP, { name: "Show exact enemy HP in shared output", hint: "Off: enemies are described as unhurt, wounded, bloodied or down.", type: Boolean, default: false });
  reg(SETTINGS.CONTEXT, { name: "Campaign context for Claude", hint: "A few sentences about your campaign, party and tone. Added to every prompt.", type: String, default: "" });
  reg(SETTINGS.STYLE, { name: "Summary style", hint: "For example: \"dramatic, about 400 words\" or \"short and factual\".", type: String, default: "vivid but faithful to the log, about 500 words" });
  reg(SETTINGS.MAX_CHARS, { name: "Maximum characters per prompt part", hint: "Long fights are split between rounds into parts of at most this size.", type: Number, default: 60000, range: { min: 10000, max: 400000, step: 5000 } });
  reg(SETTINGS.DEBUG, { name: "Debug logging", hint: "Writes extra detail to the browser console.", type: Boolean, default: false });
  game.settings.register(MODULE_ID, SETTINGS.ACTIVE_LOGS, { scope: "world", config: false, type: String, default: "{}" });

  R.registerRecorderHooks();
});

Hooks.once("ready", async () => {
  R.registerSocket();
  await R.resume();
  const api = { openPanel, logs: R.logs, startLog: R.startLog, finishLog: R.finishLog, promptParts, shareMarkdown, gmMarkdown };
  game.modules.get(MODULE_ID).api = api;
  globalThis.CombatChronicle = api;
  if (game.user.isGM && !game.user.isActiveGM) return;
});

/** A button at the top of the Combat Tracker (GM only). */
Hooks.on("renderCombatTracker", (app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector(".cc-open")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cc-open";
  btn.innerHTML = `<i class="fa-solid fa-scroll"></i> Combat Chronicle`;
  btn.addEventListener("click", () => openPanel(game.combat?.id));
  const header = root.querySelector(".combat-tracker-header, header") ?? root;
  header.append(btn);
});
