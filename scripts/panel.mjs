/**
 * GM panel (ApplicationV2). Pure HTML strings, no template files.
 * Tabs: Timeline (review/edit), Player view (what will be shared), Claude prompt (copy / download).
 */
import { MODULE_ID } from "./constants.mjs";
import * as S from "./store.mjs";
import * as R from "./recorder.mjs";
import { computeFlags, describe, fmtElapsed, makeCtx, titleOf, visible } from "./render.mjs";
import { escapeHtml as esc } from "./render.mjs";
import { gmMarkdown, promptParts, shareJson, shareMarkdown, shareCtx } from "./journal.mjs";

const { ApplicationV2 } = foundry.applications.api;
const T = (k, d) => (game.i18n.has(`COMBAT_CHRONICLE.${k}`) ? game.i18n.localize(`COMBAT_CHRONICLE.${k}`) : d);

async function copyText(text) {
  try {
    if (game.clipboard?.copyPlainText) { await game.clipboard.copyPlainText(text); return true; }
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_e) {
    return false;
  }
}

export class ChroniclePanel extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "combat-chronicle-panel",
    tag: "div",
    classes: ["combat-chronicle"],
    window: { title: "Combat Chronicle", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 760, height: 640 },
    actions: {
      tab: ChroniclePanel.#tab,
      start: ChroniclePanel.#start,
      finish: ChroniclePanel.#finish,
      pause: ChroniclePanel.#pause,
      discard: ChroniclePanel.#discard,
      snap: ChroniclePanel.#snap,
      note: ChroniclePanel.#note,
      del: ChroniclePanel.#del,
      star: ChroniclePanel.#star,
      edit: ChroniclePanel.#edit,
      copyPart: ChroniclePanel.#copyPart,
      downloadMd: ChroniclePanel.#downloadMd,
      downloadJson: ChroniclePanel.#downloadJson,
      openJournal: ChroniclePanel.#openJournal
    }
  };

  tabName = "timeline";
  combatId = null;
  #off = null;

  /** The combat this panel is looking at: the one picked, else the viewed combat, else any with a log. */
  get combat() {
    return (this.combatId && game.combats.get(this.combatId))
      || game.combat
      || game.combats.find(c => R.logFor(c.id))
      || null;
  }
  get log() {
    const c = this.combat;
    return c ? R.logFor(c.id) : null;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender?.(context, options);
    this.#off = R.onChange(() => { if (this.rendered) this.render(); });
  }

  _onClose(options) {
    this.#off?.();
    super._onClose?.(options);
  }

  async _renderHTML() {
    const combat = this.combat;
    const log = this.log;
    if (!combat) return `<p class="cc-empty">${esc(T("NoCombat", "There is no combat. Create one in the Combat Tracker first."))}</p>`;
    if (!log) {
      return `<div class="cc-empty"><p>${esc(T("NoLog", "This combat is not being recorded."))}</p>
        <button type="button" data-action="start"><i class="fa-solid fa-circle"></i> ${esc(T("Start", "Start recording"))}</button></div>`;
    }
    const recording = log.status === "recording";
    const tabs = ["timeline", "player", "prompt"].map(t =>
      `<a class="cc-tab ${this.tabName === t ? "active" : ""}" data-action="tab" data-tab="${t}">${esc(T(`Tab.${t}`, { timeline: "Timeline", player: "Player view", prompt: "Claude prompt" }[t]))}</a>`).join("");
    const nEvents = S.allEvents(log).length;
    const status = recording ? (log.paused ? "paused" : "recording") : log.status;
    return `
      <header class="cc-head">
        <div><strong>${esc(titleOf(log))}</strong><div class="cc-sub">${esc(status)} · ${nEvents} events · round ${combat.round ?? 0}</div></div>
        <div class="cc-buttons">
          <button type="button" data-action="pause"><i class="fa-solid fa-${log.paused ? "play" : "pause"}"></i> ${log.paused ? "Resume" : "Pause"}</button>
          <button type="button" data-action="snap" title="Save a map picture now"><i class="fa-solid fa-camera"></i> Snapshot</button>
          <button type="button" data-action="note"><i class="fa-solid fa-note-sticky"></i> Note</button>
          <button type="button" data-action="finish"><i class="fa-solid fa-flag-checkered"></i> Finish &amp; save journal</button>
          <button type="button" data-action="discard" title="Throw this log away"><i class="fa-solid fa-trash"></i></button>
        </div>
      </header>
      <nav class="cc-tabs">${tabs}</nav>
      <section class="cc-body">${this.tabName === "timeline" ? this.#timeline(log) : this.tabName === "player" ? this.#player(log) : this.#prompt(log)}</section>`;
  }

  _replaceHTML(result, content) {
    const body = content.querySelector(".cc-body");
    const scroll = body?.scrollTop ?? 0;
    content.innerHTML = result;
    const nb = content.querySelector(".cc-body");
    if (nb) nb.scrollTop = scroll;
  }

  #timeline(log) {
    const ctx = makeCtx(log, { mode: "gm" });
    const flags = computeFlags(log);
    const out = [];
    for (const block of [...log.turns].reverse()) {
      const lines = [...block.events].reverse().map(ev => {
        const f = flags.get(ev.id);
        return `<li class="cc-ev ${ev.highlight ? "hl" : ""} ${ev.secret ? "secret" : ""}" data-id="${ev.id}">
          <span class="t">${fmtElapsed(ev.t - log.startedAt)}</span>
          <span class="txt">${ev.offTurn ? "<em>(off-turn)</em> " : ""}${f?.length ? `<b>[${esc(f.join(", "))}]</b> ` : ""}${esc(describe(ev, ctx))}${ev.secret ? " <em>(GM only)</em>" : ""}</span>
          <span class="act">
            <a data-action="star" data-id="${ev.id}" title="Highlight"><i class="fa-${ev.highlight ? "solid" : "regular"} fa-star"></i></a>
            <a data-action="edit" data-id="${ev.id}" title="Reword"><i class="fa-solid fa-pen"></i></a>
            <a data-action="del" data-id="${ev.id}" title="Remove"><i class="fa-solid fa-xmark"></i></a>
          </span></li>`;
      }).join("");
      const title = block.n === 0 ? "Before the first turn" : `Round ${block.round}: ${esc(ctx.name(block.combatant))}`;
      out.push(`<h4>${title}</h4><ul class="cc-events">${lines || "<li class='cc-none'>No events yet</li>"}</ul>`);
    }
    return out.join("");
  }

  #player(log) {
    const ctx = shareCtx(log);
    const hidden = log.turns.flatMap(t => t.events).filter(e => !visible(e, ctx)).length;
    return `<p class="cc-note">This is what players and Claude will see. ${hidden} event(s) are held back because they are hidden or GM-only.
      Names beginning with <code>_</code> or <code>!</code> on map notes, drawings and regions stay private.</p>
      <pre class="cc-pre">${esc(shareMarkdown(log))}</pre>`;
  }

  #prompt(log) {
    const parts = promptParts(log);
    const snaps = Object.entries(log.snapshots ?? {});
    return `
      <p class="cc-note">Open Claude (a Project works best), attach the map picture(s) below, and paste the prompt.
      ${parts.length > 1 ? `<strong>This fight is long, so it is split into ${parts.length} parts. Paste them in order.</strong>` : ""}</p>
      <div class="cc-buttons">
        ${parts.map((p, i) => `<button type="button" data-action="copyPart" data-i="${i}"><i class="fa-solid fa-copy"></i> Copy ${parts.length > 1 ? `part ${i + 1}/${parts.length}` : "prompt"} (${p.length.toLocaleString()} chars)</button>`).join("")}
        <button type="button" data-action="downloadMd"><i class="fa-solid fa-download"></i> Markdown</button>
        <button type="button" data-action="downloadJson"><i class="fa-solid fa-download"></i> JSON</button>
        ${log.journalId ? `<button type="button" data-action="openJournal"><i class="fa-solid fa-book"></i> Journal</button>` : ""}
      </div>
      ${snaps.length ? `<h4>Map pictures to attach</h4><ul>${snaps.map(([k, s]) => `<li><a href="${esc(s.path)}" target="_blank">${esc(k)}</a> <code>${esc(s.path)}</code></li>`).join("")}</ul>` : `<p class="cc-note">No map pictures yet. Turn on "Map snapshots" in the module settings, or press Snapshot.</p>`}
      <textarea class="cc-prompt" readonly rows="18">${esc(parts.join("\n\n-----\n\n"))}</textarea>`;
  }

  /* -------- actions -------- */

  static #tab(_e, el) { this.tabName = el.dataset.tab; this.render(); }

  static async #start() {
    const c = this.combat;
    if (c) { R.startLog(c); this.render(); }
  }

  static async #finish() {
    const c = this.combat;
    const log = this.log;
    if (!log) return;
    const note = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Finish combat log" },
      content: `<p>Optional: how did it end? (shown to Claude)</p><textarea name="note" rows="3" style="width:100%"></textarea>`,
      ok: { label: "Save journal", callback: (_ev, btn) => btn.form.elements.note.value },
      rejectClose: false
    });
    if (note === null || note === undefined) return;
    await R.finishLog(log.combatId, { combat: c, note });
    this.render();
  }

  static async #pause() {
    const log = this.log;
    if (!log) return;
    log.paused = !log.paused;
    R.save();
  }

  static async #discard() {
    const log = this.log;
    if (!log) return;
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Discard log" }, content: "<p>Throw away everything recorded for this combat? This cannot be undone.</p>", rejectClose: false });
    if (!ok) return;
    R.logs.delete(log.combatId);
    R.save();
    this.render();
  }

  static async #snap() {
    const c = this.combat;
    if (!c) return;
    ui.notifications.info("Saving map picture...");
    const res = await R.snapshot(c, `round-${c.round}-manual-${Date.now() % 100000}`);
    if (res) ui.notifications.info("Map picture saved.");
  }

  static async #note() {
    const log = this.log;
    if (!log) return;
    const text = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Add a note to the log" },
      content: `<textarea name="text" rows="3" style="width:100%" placeholder="e.g. The ogre smashed through the barrel wall"></textarea>
        <label><input type="checkbox" name="hl"> Mark as a highlight</label>`,
      ok: { label: "Add", callback: (_ev, btn) => ({ text: btn.form.elements.text.value.trim(), hl: btn.form.elements.hl.checked }) },
      rejectClose: false
    });
    if (text?.text) R.addNote(log, text.text, { highlight: text.hl });
  }

  static #del(_e, el) {
    const log = this.log;
    if (log && S.removeEvent(log, Number(el.dataset.id))) R.save();
  }

  static #star(_e, el) {
    const ev = this.log && S.findEvent(this.log, Number(el.dataset.id));
    if (ev) { ev.highlight = !ev.highlight || undefined; R.save(); }
  }

  static async #edit(_e, el) {
    const log = this.log;
    const ev = log && S.findEvent(log, Number(el.dataset.id));
    if (!ev) return;
    const current = ev.override ?? describe(ev, makeCtx(log, { mode: "gm" }));
    const text = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Reword this event" },
      content: `<p>Replace the wording (clear it to restore the automatic text).</p><textarea name="text" rows="3" style="width:100%">${esc(current)}</textarea>`,
      ok: { label: "Save", callback: (_ev, btn) => btn.form.elements.text.value.trim() },
      rejectClose: false
    });
    if (text === null || text === undefined) return;
    ev.override = text && text !== describe({ ...ev, override: undefined }, makeCtx(log, { mode: "gm" })) ? text : undefined;
    R.save();
  }

  static async #copyPart(_e, el) {
    const log = this.log;
    if (!log) return;
    const parts = promptParts(log);
    const text = parts[Number(el.dataset.i)] ?? "";
    const ok = await copyText(text);
    if (ok) ui.notifications.info(`Copied (${text.length.toLocaleString()} characters).`);
    else ui.notifications.warn("Your browser blocked copying. Select the text in the box below and copy it by hand.");
  }

  static #downloadMd() {
    const log = this.log;
    if (log) foundry.utils.saveDataToFile(shareMarkdown(log), "text/markdown", `${fileName(log)}.md`);
  }

  static #downloadJson() {
    const log = this.log;
    if (log) foundry.utils.saveDataToFile(shareJson(log), "application/json", `${fileName(log)}.json`);
  }

  static #openJournal() {
    const j = this.log?.journalId && game.journal.get(this.log.journalId);
    j?.sheet.render(true);
  }
}

const fileName = log => titleOf(log).replace(/[^\w.-]+/g, "_");

let panel = null;
export function openPanel(combatId) {
  panel ??= new ChroniclePanel();
  if (combatId) panel.combatId = combatId;
  panel.render({ force: true });
  return panel;
}

export { gmMarkdown };
