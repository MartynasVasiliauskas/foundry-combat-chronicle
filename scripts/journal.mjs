/**
 * Output: turns a finished (or in-progress) log into Markdown / prompt text and a journal entry.
 * Privacy modes (see render.makeCtx):
 *   gm    - everything
 *   share - what players and Claude see (hidden creatures aliased, GM-only rolls dropped)
 */
import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { buildPrompt, escapeHtml, makeCtx, mdToHtml, renderMarkdown, titleOf } from "./render.mjs";

const setting = k => game.settings.get(MODULE_ID, k);

export function shareCtx(log) {
  return makeCtx(log, { mode: "share", includeHidden: setting(SETTINGS.INCLUDE_HIDDEN), revealEnemyHp: setting(SETTINGS.REVEAL_ENEMY_HP) });
}
export const gmCtx = log => makeCtx(log, { mode: "gm" });

export const gmMarkdown = log => renderMarkdown(log, gmCtx(log));
export const shareMarkdown = log => renderMarkdown(log, shareCtx(log));

export function promptParts(log) {
  return buildPrompt(log, shareCtx(log), {
    context: setting(SETTINGS.CONTEXT),
    style: setting(SETTINGS.STYLE),
    maxChars: Number(setting(SETTINGS.MAX_CHARS)) || 60000
  });
}

/** JSON with the hidden-info fields removed when sharing. */
export function shareJson(log) {
  const ctx = shareCtx(log);
  const copy = JSON.parse(JSON.stringify(log));
  delete copy.msgs;
  if (ctx.redact) {
    for (const t of copy.turns) {
      t.events = t.events.filter(e => !(e.secret || e.gmOnly));
      for (const e of t.events) scrubRefs(e, ctx);
      scrubRefs(t.combatant, ctx, t);
    }
    copy.roster.start = (copy.roster.start ?? []).filter(e => !e.ref?.hidden);
  }
  return JSON.stringify(copy, null, 2);
}

function scrubRefs(obj, ctx, holder) {
  if (!obj || typeof obj !== "object") return;
  if (obj.kind === "ref") {
    if (obj.hidden) { obj.name = ctx.name(obj); obj.tokenId = null; obj.id = null; }
    return;
  }
  for (const k of Object.keys(obj)) scrubRefs(obj[k], ctx, holder);
}

const page = (name, html, n) => ({ name, type: "text", sort: n * 100, text: { format: 1, content: html } });
const pre = txt => `<pre style="white-space:pre-wrap">${escapeHtml(txt)}</pre>`;

async function ensureFolder() {
  const name = "Combat Chronicle";
  let folder = game.folders.find(f => f.type === "JournalEntry" && f.name === name);
  if (!folder) folder = await Folder.create({ name, type: "JournalEntry" });
  return folder?.id ?? null;
}

function snapshotsHtml(log) {
  const snaps = Object.entries(log.snapshots ?? {});
  if (!snaps.length) return "";
  return `<h2>Map snapshots</h2>${snaps.map(([k, s]) => `<figure><img src="${escapeHtml(s.path)}" style="max-width:100%"><figcaption>${escapeHtml(k)} (round ${s.round ?? "?"}). ${escapeHtml((s.legend ?? []).map(l => `${l.label} = ${l.name}`).join(", "))}</figcaption></figure>`).join("")}`;
}

export async function createJournal(log) {
  const parts = promptParts(log);
  const pages = [
    page("Player recap (safe to share)", mdToHtml(shareMarkdown(log)) + snapshotsHtml(log), 1),
    page("GM full log", mdToHtml(gmMarkdown(log)), 2),
    page("Claude prompt", `<p>Copy everything below into Claude${parts.length > 1 ? ` (${parts.length} parts, send them in order)` : ""}.</p>${parts.map((p, i) => `<h3>Part ${i + 1}</h3>${pre(p)}`).join("")}`, 3),
    page("Raw data (JSON)", pre(shareJson(log)), 4)
  ];
  const entry = await JournalEntry.create({
    name: `Combat: ${titleOf(log)}`,
    folder: await ensureFolder(),
    pages,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
    flags: { [MODULE_ID]: { logId: log.id, combatLog: true } }
  });
  return entry.id;
}
