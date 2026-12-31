/**
 * Pure rendering: log -> Markdown, highlights, statistics, round recaps, privacy redaction,
 * and the Claude prompt (split into parts for long fights). No Foundry globals in here.
 */
import { allEvents } from "./store.mjs";

const pad2 = n => String(n).padStart(2, "0");
export const fmtElapsed = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
};
const fmtDuration = ms => {
  const m = Math.round(ms / 60000);
  if (m < 1) return "under a minute";
  return m === 1 ? "1 minute" : `${m} minutes`;
};
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function hpState(value, max) {
  if (value == null || !max) return "unknown";
  if (value <= 0) return "down";
  if (value <= max / 2) return "bloodied";
  if (value < max) return "wounded";
  return "unhurt";
}

/* -------------------------------------------- */
/*  Context: privacy + naming                    */
/* -------------------------------------------- */

/**
 * mode "gm"    : everything, with timestamps.
 * mode "share" : the version that goes to players and to Claude. Hidden creatures are aliased,
 *                GM-only rolls are dropped, and enemy HP shows as a state (unless overridden).
 */
export function makeCtx(log, { mode = "gm", includeHidden = false, revealEnemyHp = false } = {}) {
  const redact = mode !== "gm" && !includeHidden;
  const hideHp = mode !== "gm" && !revealEnemyHp;
  const aliases = new Map();
  const name = ref => {
    if (!ref) return "Someone";
    if (redact && ref.hidden) {
      const k = ref.tokenId ?? ref.name;
      if (!aliases.has(k)) aliases.set(k, `Unseen creature ${aliases.size + 1}`);
      return aliases.get(k);
    }
    return ref.name;
  };
  const showHp = ref => !hideHp || !!(ref && (ref.side === "party" || ref.side === "ally"));
  const label = s => (s && !(redact && /^[_!]/.test(s)) ? s.replace(/^[_!]/, "") : null);
  return { log, mode, redact, hideHp, name, showHp, label, timestamps: mode === "gm", units: log.map?.grid?.units || "ft" };
}

const HIDE_WHEN_ACTOR_HIDDEN = new Set(["move", "target", "condition", "resource", "join", "leave", "initiative", "check", "roll", "say", "use"]);

export function visible(ev, ctx) {
  if (!ctx.redact) return true;
  if (ev.secret || ev.gmOnly) return false;
  if (ev.actor?.hidden && HIDE_WHEN_ACTOR_HIDDEN.has(ev.type)) return false;
  if (ev.type === "hp" && ev.target?.hidden && !ev.cause) return false;
  if (ev.type === "target" && ev.target?.hidden) return false;
  return true;
}

/* -------------------------------------------- */
/*  Small formatters                             */
/* -------------------------------------------- */

export function fmtLoc(l, ctx) {
  if (!l?.cell) return "an unknown spot";
  let s = `C${l.cell.col},R${l.cell.row}`;
  const regions = (l.regions ?? []).map(ctx.label).filter(Boolean);
  const near = ctx.label(l.near);
  if (regions.length) s += ` in "${regions.join(" / ")}"`;
  if (near && !regions.includes(near)) s += ` near "${near}"`;
  if (l.elevation) s += ` at ${l.elevation} ${ctx.units} elevation`;
  return s;
}

function names(refs, ctx, { dropHidden = false } = {}) {
  const list = (refs ?? []).filter(r => r && !(dropHidden && ctx.redact && r.hidden)).map(ctx.name);
  return [...new Set(list)];
}

function joinList(arr) {
  if (arr.length <= 1) return arr.join("");
  return `${arr.slice(0, -1).join(", ")} and ${arr[arr.length - 1]}`;
}

function hpText(ref, hp, ctx) {
  if (!hp) return "";
  if (!ctx.showHp(ref)) return hpState(hp.value, hp.max);
  let s = `${hp.value}/${hp.max} HP`;
  if (hp.temp) s += ` (+${hp.temp} temp)`;
  return `${s} (${hpState(hp.value, hp.max)})`;
}

const ADV = { 1: " with advantage", "-1": " with disadvantage" };

/* -------------------------------------------- */
/*  Event descriptions                           */
/* -------------------------------------------- */

export function describe(ev, ctx) {
  if (ev.override) return ev.override;
  const who = ctx.name(ev.actor);
  const u = ctx.units;
  switch (ev.type) {
    case "move": {
      if (ev.undo) return `${who}'s movement was undone (back to ${fmtLoc(ev.to, ctx)})`;
      const how = ev.teleport ? "teleported" : ev.forced ? "was moved" : ev.action && ev.action !== "walk" ? `moved (${ev.action})` : "moved";
      let s = `${who} ${how} ${ev.distance ?? "?"} ${u} from ${fmtLoc(ev.from, ctx)} to ${fmtLoc(ev.to, ctx)}`;
      if (ev.cost != null && ev.distance != null && ev.cost > ev.distance) s += ` (difficult terrain, cost ${ev.cost} ${u})`;
      const adj = names(ev.adjacent, ctx, { dropHidden: true });
      if (adj.length) s += `, ending next to ${joinList(adj)}`;
      return s;
    }
    case "target": {
      const t = names(ev.targets ?? [ev.target], ctx);
      return ev.on === false ? `${who} cleared target ${joinList(t)}` : `${who} targeted ${joinList(t)}`;
    }
    case "use": {
      let s = `${who} used ${ev.item?.name ?? "an ability"}`;
      if (ev.activity?.name && ev.activity.name !== ev.item?.name) s += ` (${ev.activity.name})`;
      if (ev.spellLevel != null && ev.item?.type === "spell") s += ev.spellLevel === 0 ? " (cantrip)" : ` at level ${ev.spellLevel}`;
      if (ev.reaction) s += " as a reaction";
      const t = names(ev.targets?.map(x => x.ref), ctx);
      if (t.length) s += ` on ${joinList(t)}`;
      return s;
    }
    case "attack": {
      const nat = ev.natural != null ? ` (d20: ${ev.natural}${ADV[ev.advantage] ?? ""})` : "";
      let s = `${who} attacked with ${ev.item?.name ?? "an attack"}: ${ev.total}${nat}`;
      const results = (ev.targets ?? []).map(t => {
        const res = ev.fumble ? "MISS (natural 1)" : t.hit === true ? (ev.crit ? "CRITICAL HIT" : "HIT") : t.hit === false ? "MISS" : "result unknown";
        const ac = t.ac != null && ctx.showHp(t.ref) ? ` (AC ${t.ac})` : "";
        return `${ctx.name(t.ref)}${ac} → ${res}`;
      });
      if (results.length) s += ` vs ${results.join("; ")}`;
      else if (ev.crit) s += " (critical)";
      else if (ev.fumble) s += " (natural 1)";
      return s;
    }
    case "damage": {
      const parts = (ev.parts ?? []).filter(p => p.total).map(p => `${p.total}${p.type ? ` ${p.type}` : ""}`);
      const t = names(ev.targets, ctx);
      const what = ev.heal ? "healing" : "damage";
      let s = `${who} rolled ${ev.total} ${what}`;
      if (parts.length > 1 || (parts.length === 1 && ev.parts[0].type)) s += ` (${parts.join(" + ")})`;
      if (ev.crit) s += " (critical)";
      if (ev.item?.name) s += ` with ${ev.item.name}`;
      if (t.length) s += ` ${ev.heal ? "for" : "against"} ${joinList(t)}`;
      return s;
    }
    case "save": {
      const what = ev.concentration ? "concentration save" : `${ev.label ?? "saving"} save`;
      let s = `${who} made a ${what}: ${ev.total}`;
      if (ev.natural === 20 || ev.natural === 1) s += ` (natural ${ev.natural})`;
      if (ev.dc != null) s += ` vs DC ${ev.dc}`;
      if (ev.success != null) s += ev.success ? " → success" : ev.concentration ? " → FAILED, concentration lost" : " → failure";
      return s;
    }
    case "check": {
      let s = `${who} made a ${ev.label ?? "ability"} check: ${ev.total}`;
      if (ev.dc != null) s += ` vs DC ${ev.dc}`;
      if (ev.success != null) s += ev.success ? " → success" : " → failure";
      return s;
    }
    case "death_save": {
      let r = ev.natural === 20 ? "NATURAL 20: regains 1 HP" : ev.natural === 1 ? "NATURAL 1: two failures" : ev.total >= 10 ? "success" : "failure";
      const tally = ev.tally ? ` (${ev.tally.success ?? 0} successes, ${ev.tally.failure ?? 0} failures)` : "";
      return `${who} rolled a death saving throw: ${ev.total} → ${r}${tally}`;
    }
    case "roll":
      return `${who} rolled ${ev.flavor ? `${ev.flavor}: ` : ""}${ev.total}${ev.formula ? ` (${ev.formula})` : ""}`;
    case "say":
      return ev.emote ? `${who} ${ev.text}` : `${who} says: "${ev.text}"`;
    case "initiative":
      return `${who} rolled initiative: ${ev.value}`;
    case "hp": {
      const tgt = ctx.name(ev.target);
      const delta = ev.after.value - ev.before.value + ((ev.after.temp ?? 0) - (ev.before.temp ?? 0));
      const verb = delta < 0 ? "took" : "regained";
      const amount = ctx.showHp(ev.target) ? ` ${Math.abs(delta)}` : "";
      let s = `${tgt} ${verb}${amount} ${delta < 0 ? "damage" : "HP"}`;
      if (ev.cause) {
        const by = ev.cause.by ? ctx.name(ev.cause.by) : null;
        const src = ev.cause.item ? `${by ? `${by}'s ` : ""}${ev.cause.item}` : by;
        if (src) s += ` from ${src}${ev.cause.likely ? " (probably)" : ""}`;
      } else if (delta < 0) {
        s += " (no recorded cause)";
      }
      s += `, now ${hpText(ev.target, ev.after, ctx)}`;
      if (ev.down) s += ev.target?.side === "party" ? ". FALLS UNCONSCIOUS" : ". DROPS";
      if (ev.revived) s += ". BACK ON THEIR FEET";
      return s;
    }
    case "condition": {
      const nm = ev.name ?? "a condition";
      if (ev.concentration) return ev.on ? `${who} began concentrating${ev.source ? ` on ${ev.source}` : ""}` : `${who} stopped concentrating${ev.source ? ` on ${ev.source}` : ""}`;
      return ev.on ? `${who} is now ${nm}` : `${who} is no longer ${nm}`;
    }
    case "defeated":
      return ev.on ? `${who} was marked defeated` : `${who} is no longer marked defeated`;
    case "reveal":
      return ev.on ? `${who} was revealed` : `${who} vanished from view`;
    case "join":
      return `${who} joined the fight${ev.loc ? ` at ${fmtLoc(ev.loc, ctx)}` : ""}`;
    case "leave":
      return `${who} left the fight`;
    case "resource":
      return `${who}: ${ev.label} now ${ev.value}${ev.max != null ? `/${ev.max}` : ""}`;
    case "note":
      return `GM note: ${ev.text}`;
    case "map_change":
      return `The fight moved to a new map: ${ev.map?.name ?? "unknown"}`;
    default:
      return `${who}: ${ev.type}`;
  }
}

/* -------------------------------------------- */
/*  Highlights, recaps, statistics               */
/* -------------------------------------------- */

export function computeFlags(log) {
  const flags = new Map();
  const add = (ev, f) => {
    if (!flags.has(ev.id)) flags.set(ev.id, []);
    if (!flags.get(ev.id).includes(f)) flags.get(ev.id).push(f);
  };
  let firstBlood = false;
  for (const ev of allEvents(log)) {
    if (ev.highlight) add(ev, "GM HIGHLIGHT");
    if (ev.type === "attack") {
      if (ev.crit) add(ev, "CRITICAL HIT");
      if (ev.fumble) add(ev, "NATURAL 1");
    }
    if (ev.type === "hp") {
      const delta = ev.after.value - ev.before.value;
      if (delta < 0 && !firstBlood) { firstBlood = true; add(ev, "FIRST BLOOD"); }
      if (ev.down) add(ev, ev.target?.side === "party" || ev.target?.side === "ally" ? "ALLY DOWN" : "TAKEDOWN");
      if (ev.revived) add(ev, "BACK UP");
      if (ev.bloodied) add(ev, "BLOODIED");
      if (delta < 0 && ev.before.max && -delta >= ev.before.max / 2) add(ev, "MASSIVE HIT");
    }
    if (ev.type === "save" && ev.concentration && ev.success === false) add(ev, "CONCENTRATION BROKEN");
    if (ev.type === "death_save" && ev.natural === 20) add(ev, "NAT 20 DEATH SAVE");
    if (ev.type === "defeated" && ev.on) add(ev, "DEFEATED");
  }
  return flags;
}

const refKey = r => r?.tokenId ?? r?.name ?? "?";

export function computeStats(log, ctx) {
  const stats = new Map();
  const get = ref => {
    const k = refKey(ref);
    if (!stats.has(k)) stats.set(k, { ref, dealt: 0, taken: 0, healGiven: 0, healTaken: 0, attacks: 0, hits: 0, crits: 0, takedowns: 0, downed: 0, moved: 0 });
    return stats.get(k);
  };
  for (const ev of allEvents(log)) {
    if (ctx && !visible(ev, ctx)) continue;
    if (ev.type === "hp") {
      const d = ev.after.value - ev.before.value;
      const tgt = get(ev.target);
      const by = ev.cause?.by ? get(ev.cause.by) : null;
      if (d < 0) { tgt.taken += -d; if (by) by.dealt += -d; }
      else { tgt.healTaken += d; if (by) by.healGiven += d; }
      if (ev.down) { tgt.downed++; if (by) by.takedowns++; }
    } else if (ev.type === "attack" && ev.actor) {
      const s = get(ev.actor);
      s.attacks++;
      if ((ev.targets ?? []).some(t => t.hit)) s.hits++;
      if (ev.crit) s.crits++;
    } else if (ev.type === "move" && ev.actor && !ev.undo && !ev.forced) {
      get(ev.actor).moved += ev.distance ?? 0;
    }
  }
  return [...stats.values()];
}

function roundRecap(events, ctx) {
  let toEnemies = 0, toParty = 0, healed = 0, crits = 0;
  const fell = [];
  for (const ev of events) {
    if (ev.type === "hp") {
      const d = ev.after.value - ev.before.value;
      const side = ev.target?.side;
      if (d < 0) { if (side === "party" || side === "ally") toParty -= d; else toEnemies -= d; }
      else healed += d;
      if (ev.down) fell.push(ctx.name(ev.target));
    }
    if (ev.type === "attack" && ev.crit) crits++;
  }
  const parts = [];
  if (toEnemies) parts.push(`damage to enemies ${toEnemies}`);
  if (toParty) parts.push(`damage to the party ${toParty}`);
  if (healed) parts.push(`healing ${healed}`);
  if (crits) parts.push(plural(crits, "critical hit"));
  if (fell.length) parts.push(`fell: ${joinList(fell)}`);
  return parts.length ? parts.join(" · ") : "no damage dealt";
}

/* -------------------------------------------- */
/*  Sections                                     */
/* -------------------------------------------- */

function mergeTargets(events, ctx) {
  if (ctx.mode === "gm") return events;
  const out = [];
  for (const ev of events) {
    if (ev.type === "target" && ev.on === false) continue;
    const prev = out[out.length - 1];
    if (ev.type === "target" && prev?.type === "target" && refKey(prev.actor) === refKey(ev.actor) && !ev.override && !prev.override) {
      const merged = { ...prev, targets: [...(prev.targets ?? [prev.target]), ev.target] };
      out[out.length - 1] = merged;
      continue;
    }
    out.push(ev);
  }
  return out;
}

function eventLine(ev, ctx, flags) {
  const pre = ctx.timestamps ? `\`${fmtElapsed(ev.t - ctx.log.startedAt)}\` ` : "";
  const off = ev.offTurn ? (ev.reaction ? "(reaction) " : "(off-turn) ") : ev.reaction ? "(reaction) " : "";
  const f = flags.get(ev.id);
  const tag = f?.length ? `**[${f.join(", ")}]** ` : "";
  const secret = ctx.mode === "gm" && (ev.secret || ev.gmOnly) ? " *(GM only)*" : "";
  return `- ${pre}${off}${tag}${describe(ev, ctx)}${secret}`;
}

function stateLine(label, st, ref, ctx) {
  if (!st) return null;
  const parts = [];
  if (st.loc) parts.push(fmtLoc(st.loc, ctx));
  if (st.hp) parts.push(hpText(ref, st.hp, ctx));
  if (st.conditions?.length) parts.push(st.conditions.join(", "));
  const ne = st.nearestEnemy;
  if (ne && !(ctx.redact && ne.ref?.hidden)) parts.push(`nearest foe ${ctx.name(ne.ref)} ${ne.distance} ${ctx.units} away`);
  const adj = names(st.adjacentEnemies, ctx, { dropHidden: true });
  if (adj.length) parts.push(`in melee with ${joinList(adj)}`);
  return parts.length ? `*${label}:* ${parts.join(" · ")}` : null;
}

function rosterLine(entry, ctx, { withStart = true } = {}) {
  const r = entry.ref;
  const bits = [r.side];
  const d = entry.details ?? {};
  if (d.summary) bits.push(d.summary);
  let s = `- **${ctx.name(r)}** (${bits.filter(Boolean).join(", ")})`;
  const stats = [];
  if (entry.hp) stats.push(hpText(r, entry.hp, ctx));
  if (d.ac != null && ctx.showHp(r)) stats.push(`AC ${d.ac}`);
  if (d.speed) stats.push(`speed ${d.speed}`);
  if (entry.initiative != null) stats.push(`initiative ${entry.initiative}`);
  if (stats.length) s += `: ${stats.join(", ")}`;
  if (withStart && entry.loc) s += `; at ${fmtLoc(entry.loc, ctx)}`;
  if (entry.conditions?.length) s += `; ${entry.conditions.join(", ")}`;
  return s;
}

export function battlefieldSection(log, ctx) {
  const m = log.map ?? {};
  const g = m.grid ?? {};
  const L = ["## Battlefield"];
  L.push(`- **Map:** ${m.name ?? "Unknown scene"}${m.navName && m.navName !== m.name ? ` (shown to players as "${m.navName}")` : ""}`);
  if (m.cols && m.rows) L.push(`- **Size:** ${m.cols} × ${m.rows} squares (${m.cols * (g.distance ?? 5)} × ${m.rows * (g.distance ?? 5)} ${ctx.units}), ${g.distance ?? 5} ${ctx.units} per square`);
  if (m.lighting) L.push(`- **Lighting:** ${m.lighting}`);
  if (m.gmDescription) L.push(`- **GM description:** ${m.gmDescription}`);
  if (m.sceneNotes && !ctx.redact) L.push(`- **Scene journal notes:** ${m.sceneNotes}`);
  else if (m.sceneNotes && m.sceneNotesPublic) L.push(`- **Scene journal notes:** ${m.sceneNotes}`);
  const places = (m.places ?? []).filter(p => !(ctx.redact && p.gmOnly)).map(p => ({ ...p, label: ctx.label(p.name) })).filter(p => p.label);
  if (places.length) L.push(`- **Named locations:** ${places.map(p => `"${p.label}" (${p.where})`).join("; ")}`);
  const changes = allEvents(log).filter(e => e.type === "map_change");
  for (const c of changes) L.push(`- **Map change (round ${c.round}):** the fight continued on "${c.map?.name}"`);
  const snaps = Object.keys(log.snapshots ?? {});
  if (snaps.length) L.push(`- **Map images:** ${snaps.length} tactical snapshot(s) (${snaps.join(", ")}). The grid labels on them match the coordinates in this log.`);
  L.push("- **Coordinates:** C = column counted from the left, R = row counted from the top, starting at 1.");
  return L.join("\n");
}

export function combatantsSection(log, ctx) {
  const L = ["## Combatants at the start"];
  const groups = { party: [], ally: [], enemy: [], neutral: [], unknown: [] };
  for (const e of log.roster?.start ?? []) {
    if (ctx.redact && e.ref.hidden) continue;
    (groups[e.ref.side] ?? groups.unknown).push(e);
  }
  const titles = { party: "Party", ally: "Allies", enemy: "Enemies", neutral: "Neutral", unknown: "Other" };
  for (const [k, list] of Object.entries(groups)) {
    if (!list.length) continue;
    L.push(`**${titles[k]}**`);
    for (const e of list) L.push(rosterLine(e, ctx));
  }
  if (ctx.redact && (log.roster?.start ?? []).some(e => e.ref.hidden)) L.push("*Some creatures were hidden at the start and are not listed.*");
  return L.join("\n");
}

export function highlightsSection(log, ctx, flags) {
  const L = ["## Highlights (auto-detected)"];
  const blockOf = new Map(log.turns.flatMap(t => t.events.map(e => [e.id, t])));
  for (const ev of allEvents(log)) {
    const f = flags.get(ev.id);
    if (!f?.length || !visible(ev, ctx)) continue;
    const b = blockOf.get(ev.id);
    L.push(`- Round ${b?.round ?? "?"}: **${f.join(", ")}**. ${describe(ev, ctx)}`);
  }
  if (L.length === 1) L.push("- Nothing special was detected.");
  return L.join("\n");
}

/** Timeline grouped per round. Returns [{ round, text }] so the prompt can be split by round. */
export function timelineRounds(log, ctx, flags) {
  const rounds = new Map();
  for (const block of log.turns) {
    const events = mergeTargets(block.events.filter(e => visible(e, ctx)), ctx);
    const hiddenTurn = ctx.redact && block.combatant?.hidden;
    if (block.n === 0 && !events.length) continue;
    if (hiddenTurn && !events.length) continue;
    if (!rounds.has(block.round)) rounds.set(block.round, { round: block.round, lines: [], events: [] });
    const R = rounds.get(block.round);
    if (block.roundStart?.length) {
      const pos = block.roundStart.filter(p => !(ctx.redact && p.ref.hidden));
      if (pos.length) {
        R.lines.push("*Positions at the start of the round:*");
        for (const p of pos) R.lines.push(`  - ${ctx.name(p.ref)}: ${fmtLoc(p.loc, ctx)}${p.hp ? `, ${hpText(p.ref, p.hp, ctx)}` : ""}${p.conditions?.length ? `, ${p.conditions.join(", ")}` : ""}`);
      }
    }
    if (block.n === 0) R.lines.push("### Before the first turn");
    else {
      const dur = block.endedAt && ctx.timestamps ? ` (${fmtElapsed(block.endedAt - block.startedAt)})` : "";
      R.lines.push(`### ${ctx.name(block.combatant)}'s turn${hiddenTurn ? "" : block.combatant?.side ? ` [${block.combatant.side}]` : ""}${dur}`);
      if (!hiddenTurn) {
        const s = stateLine("Starts", block.start, block.combatant, ctx);
        if (s) R.lines.push(s);
      }
    }
    if (!events.length) R.lines.push("- No recorded actions.");
    for (const ev of events) R.lines.push(eventLine(ev, ctx, flags));
    if (block.n !== 0 && !hiddenTurn) {
      const e = stateLine("Ends", block.end, block.combatant, ctx);
      if (e) R.lines.push(e);
    }
    R.events.push(...events);
  }
  return [...rounds.values()].map(R => ({
    round: R.round,
    text: `${R.round === 0 ? "## Setup" : `## Round ${R.round}`}\n${R.lines.join("\n")}${R.round ? `\n*Round ${R.round} recap:* ${roundRecap(R.events, ctx)}` : ""}`
  }));
}

export function outcomeSection(log, ctx) {
  const o = log.outcome;
  const L = ["## Outcome"];
  if (!o) { L.push("- The combat is still being recorded."); return L.join("\n"); }
  const res = { victory: "The party won", defeat: "The party was defeated", unresolved: "No clear winner (fled, parley, or ended early)" }[o.result] ?? o.result;
  L.push(`- **Result:** ${res}`);
  L.push(`- **Length:** ${plural(o.rounds ?? 0, "round")}, ${fmtDuration(o.durationMs ?? 0)} of real time`);
  if (o.note) L.push(`- **GM note on the outcome:** ${o.note}`);
  L.push("**Final state:**");
  for (const f of o.final ?? []) {
    if (ctx.redact && f.ref.hidden) continue;
    L.push(`- ${ctx.name(f.ref)} [${f.ref.side}]: ${f.state}${f.hp ? `, ${hpText(f.ref, f.hp, ctx)}` : ""}${f.loc ? ` at ${fmtLoc(f.loc, ctx)}` : ""}${f.conditions?.length ? `, ${f.conditions.join(", ")}` : ""}`);
  }
  return L.join("\n");
}

export function statsSection(log, ctx) {
  const L = ["## Statistics"];
  const stats = computeStats(log, ctx).filter(s => !(ctx.redact && s.ref?.hidden && !s.dealt));
  stats.sort((a, b) => b.dealt - a.dealt);
  for (const s of stats) {
    const p = [];
    if (s.dealt) p.push(`dealt ${s.dealt}`);
    if (s.taken) p.push(`took ${s.taken}`);
    if (s.healGiven) p.push(`healed others ${s.healGiven}`);
    if (s.healTaken) p.push(`was healed ${s.healTaken}`);
    if (s.attacks) p.push(`${plural(s.attacks, "attack")} (${s.hits} hit${s.crits ? `, ${plural(s.crits, "crit")}` : ""})`);
    if (s.takedowns) p.push(`${plural(s.takedowns, "takedown")}`);
    if (s.downed) p.push(`went down ${s.downed}×`);
    if (s.moved) p.push(`moved ${s.moved} ${ctx.units}`);
    if (p.length) L.push(`- ${ctx.name(s.ref)}: ${p.join(" · ")}`);
  }
  if (L.length === 1) L.push("- No statistics recorded.");
  return L.join("\n");
}

/* -------------------------------------------- */
/*  Whole documents                              */
/* -------------------------------------------- */

export function titleOf(log) {
  const d = new Date(log.startedAt);
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return `${log.map?.name ?? "Combat"} — ${date}`;
}

export function renderMarkdown(log, ctx) {
  const flags = computeFlags(log);
  return [
    `# ${titleOf(log)}`,
    battlefieldSection(log, ctx),
    combatantsSection(log, ctx),
    highlightsSection(log, ctx, flags),
    ...timelineRounds(log, ctx, flags).map(r => r.text),
    outcomeSection(log, ctx),
    statsSection(log, ctx)
  ].join("\n\n");
}

export function claudeInstructions(log, { context, style } = {}) {
  const units = log.map?.grid?.units || "ft";
  return [
    "# Combat Chronicle export (D&D 5e, Foundry VTT)",
    "You are the chronicler for a D&D 5e campaign. Below is an automatically recorded log of one combat. Write a clear, readable summary of the fight.",
    "",
    "Structure:",
    "1. **The Battlefield.** Describe where the fight took place, using the map name, GM description, lighting, scene notes and named locations. If map images are attached, use them (their grid labels match the C/R coordinates in the log). Explain how the terrain shaped the fight: choke points, cover, elevation, distances.",
    "2. **Round by round.** One short paragraph per round: who moved where, who targeted whom, what they did, and what happened. Keep positions concrete, for example \"Thorin charged 30 ft across the hall to the goblin by the north door\".",
    "3. **Turning points.** The 2 to 4 moments that decided the fight. Use the Highlights list as a guide.",
    "4. **Outcome.** Who won, who fell, the final state of each side, and notable resources spent.",
    "5. **Notable performances.** A short MVP-style note backed by the statistics.",
    "",
    "Rules:",
    "- Only state what is in the log. Never invent rolls, damage, deaths or positions.",
    "- If something is unclear (for example an HP change with no recorded cause), say so briefly. Don't guess.",
    "- Use names exactly as written. \"Unseen creature N\" means a hidden enemy, so keep it mysterious.",
    "- \"(off-turn)\" or \"(reaction)\" lines happened during another creature's turn, often reactions or opportunity attacks.",
    `- Distances are in ${units}. Enemy HP may appear only as a state (unhurt, wounded, bloodied, down).`,
    style ? `- Style: ${style}` : null,
    context ? `\n## Campaign context\n${context}` : null
  ].filter(x => x !== null).join("\n");
}

/**
 * Build the prompt for Claude. Returns an array of parts; each part fits within `maxChars`.
 * A short fight is one part. A long fight is split between rounds, and each part says how to continue.
 */
export function buildPrompt(log, ctx, { context = "", style = "", maxChars = 60000 } = {}) {
  const flags = computeFlags(log);
  const head = [
    claudeInstructions(log, { context, style }),
    `# ${titleOf(log)}`,
    battlefieldSection(log, ctx),
    combatantsSection(log, ctx),
    highlightsSection(log, ctx, flags)
  ].join("\n\n");
  const tail = [outcomeSection(log, ctx), statsSection(log, ctx)].join("\n\n");
  const rounds = timelineRounds(log, ctx, flags).map(r => r.text);

  const whole = [head, ...rounds, tail].join("\n\n");
  if (whole.length <= maxChars) return [whole];

  const budget = Math.max(2000, maxChars - 400);
  const chunks = [];
  let cur = head;
  for (const r of [...rounds, tail]) {
    if (cur.length + r.length + 2 > budget && cur.length) { chunks.push(cur); cur = r; }
    else cur = cur ? `${cur}\n\n${r}` : r;
  }
  if (cur) chunks.push(cur);
  const n = chunks.length;
  return chunks.map((c, i) => {
    const last = i === n - 1;
    const note = last
      ? `> Part ${i + 1} of ${n}, the final part. You now have the whole log. Write the summary as instructed in part 1.`
      : `> Part ${i + 1} of ${n} of a combat log. Reply only with "Received part ${i + 1} of ${n}" and wait for the next part.`;
    return `${note}\n\n${c}`;
  });
}

/* -------------------------------------------- */
/*  Minimal Markdown -> HTML (for journal pages) */
/* -------------------------------------------- */

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = s => esc(s)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  .replace(/\*([^*]+)\*/g, "<em>$1</em>");

export function mdToHtml(md) {
  const out = [];
  let depth = 0;
  const closeTo = d => { while (depth > d) { out.push("</ul>"); depth--; } };
  for (const raw of md.split("\n")) {
    const m = raw.match(/^(\s*)- (.*)$/);
    if (m) {
      const d = m[1].length >= 2 ? 2 : 1;
      while (depth < d) { out.push("<ul>"); depth++; }
      closeTo(d);
      out.push(`<li>${inline(m[2])}</li>`);
      continue;
    }
    closeTo(0);
    const h = raw.match(/^(#{1,4}) (.*)$/);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (raw.startsWith("> ")) { out.push(`<blockquote>${inline(raw.slice(2))}</blockquote>`); continue; }
    if (raw.trim()) out.push(`<p>${inline(raw)}</p>`);
  }
  closeTo(0);
  return out.join("\n");
}

export const escapeHtml = esc;
