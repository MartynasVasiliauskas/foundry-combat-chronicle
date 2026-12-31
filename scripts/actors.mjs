/**
 * Readers for D&D 5e actor/combatant state. Defensive: any missing field degrades to null/empty.
 */
import { isHostile, locate, makeRef, rangeBetween } from "./geometry.mjs";

export function hpOf(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || hp.max == null) return null;
  return { value: Number(hp.value ?? 0), max: Number(hp.max ?? 0), temp: Number(hp.temp ?? 0) };
}

export function conditionsOf(actor) {
  const out = [];
  for (const id of actor?.statuses ?? []) {
    const cfg = CONFIG.statusEffects?.find(s => s.id === id);
    out.push(game.i18n.localize(cfg?.name ?? id));
  }
  return out;
}

const CR = { 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" };

export function detailsOf(actor) {
  const sys = actor?.system ?? {};
  const out = { ac: sys.attributes?.ac?.value ?? null, speed: null, summary: "" };
  const mv = sys.attributes?.movement;
  if (mv) {
    const units = mv.units ?? "ft";
    const parts = ["walk", "fly", "swim", "climb", "burrow"].filter(k => mv[k]).map(k => (k === "walk" ? `${mv[k]} ${units}` : `${k} ${mv[k]} ${units}`));
    out.speed = parts.join(", ") || null;
  }
  try {
    if (actor?.type === "character") {
      const classes = Object.values(actor.classes ?? {}).map(c => `${c.name} ${c.system?.levels ?? ""}`.trim());
      const race = actor.system?.details?.race?.name ?? actor.items?.find(i => i.type === "race")?.name;
      out.summary = [race, classes.join(" / ")].filter(Boolean).join(" ") || `level ${sys.details?.level ?? "?"}`;
    } else {
      const cr = sys.details?.cr;
      const type = sys.details?.type?.value;
      out.summary = [cr != null ? `CR ${CR[cr] ?? cr}` : null, type].filter(Boolean).join(" ");
    }
  } catch (_e) { /* summary is optional */ }
  return out;
}

/** The combatants of `combat` that are hostile to `combatant`, with their distance. */
function relations(combat, combatant) {
  const token = combatant.token;
  const me = makeRef(combatant);
  const out = [];
  for (const o of combat.combatants) {
    if (o.id === combatant.id || !o.token || o.isDefeated) continue;
    if (o.token.parent?.id !== token.parent?.id) continue;
    const ref = makeRef(o);
    if (!isHostile(me.side, ref.side)) continue;
    out.push({ ref, ...rangeBetween(token, o.token) });
  }
  return out;
}

/** Position, health, conditions and who is near, for one combatant right now. */
export function stateOf(combat, combatant) {
  const token = combatant?.token;
  if (!token) return null;
  const rel = relations(combat, combatant);
  let nearest = null;
  for (const r of rel) if (!nearest || r.distance < nearest.distance) nearest = { ref: r.ref, distance: r.distance };
  return {
    loc: locate(token.parent, token),
    hp: hpOf(combatant.actor),
    conditions: conditionsOf(combatant.actor),
    nearestEnemy: nearest,
    adjacentEnemies: rel.filter(r => r.adjacent).map(r => r.ref)
  };
}

export function adjacentHostiles(combat, combatant) {
  return relations(combat, combatant).filter(r => r.adjacent).map(r => r.ref);
}

export function rosterEntry(combat, combatant) {
  const token = combatant.token;
  return {
    ref: makeRef(combatant),
    hp: hpOf(combatant.actor),
    details: detailsOf(combatant.actor),
    initiative: combatant.initiative ?? null,
    loc: token ? locate(token.parent, token) : null,
    conditions: conditionsOf(combatant.actor)
  };
}

export function finalEntry(combatant) {
  const hp = hpOf(combatant.actor);
  let state = "standing";
  if (combatant.isDefeated || (hp && hp.value <= 0)) state = combatant.actor?.type === "character" ? "down or dead" : "defeated";
  else if (hp && hp.value <= hp.max / 2) state = "bloodied";
  else if (hp && hp.value < hp.max) state = "wounded";
  else if (hp) state = "unhurt";
  return {
    ref: makeRef(combatant),
    state,
    hp,
    loc: combatant.token ? locate(combatant.token.parent, combatant.token) : null,
    conditions: conditionsOf(combatant.actor)
  };
}

export function computeOutcome(combat) {
  const entries = [...combat.combatants].map(c => ({ c, side: makeRef(c).side }));
  const alive = ({ c }) => !c.isDefeated && (hpOf(c.actor)?.value ?? 1) > 0;
  const enemies = entries.filter(e => e.side === "enemy");
  const party = entries.filter(e => e.side === "party");
  let result = "unresolved";
  if (enemies.length && !enemies.some(alive) && party.some(alive)) result = "victory";
  else if (party.length && !party.some(alive)) result = "defeat";
  return result;
}
