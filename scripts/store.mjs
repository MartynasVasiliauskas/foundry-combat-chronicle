/**
 * Pure data model for a combat log. No Foundry globals in here, so it can be unit-tested anywhere.
 *
 * Log shape
 *   { v, id, combatId, startedAt, endedAt, status, paused, map, system, roster:{start,end}, turns[], outcome, msgs, seq }
 * Turn block
 *   { n, round, turn, key, combatant:ref|null, startedAt, endedAt, start, end, events[] }
 *   Block 0 is "setup" (round 0, before the first turn). Everything that happens during a turn
 *   (including other people's reactions) is appended to the block that is open at that moment.
 * Event (always JSON-safe)
 *   { id, t, round, turn, type, actor:ref|null, key?, secret?, offTurn?, ...typeSpecific }
 *   types: move target use attack damage save check roll initiative death_save hp condition
 *          down revived defeated join leave resource note map_change
 * Ref
 *   { kind:"ref", id, tokenId, name, hidden, side }
 */
import { LOG_VERSION } from "./constants.mjs";

export function createLog({ combatId, map, system, rosterStart }) {
  const now = Date.now();
  return {
    v: LOG_VERSION,
    id: `${combatId}-${now}`,
    combatId,
    startedAt: now,
    endedAt: null,
    status: "recording",
    paused: false,
    map,
    system,
    roster: { start: rosterStart ?? [], end: null },
    turns: [{ n: 0, round: 0, turn: -1, key: "setup", combatant: null, startedAt: now, endedAt: null, start: null, end: null, events: [] }],
    outcome: null,
    journalId: null,
    snapshots: {},
    msgs: {},
    seq: 0
  };
}

export const currentBlock = log => log.turns[log.turns.length - 1];

export function openTurn(log, { round, turn, key, combatant, start }) {
  const prev = currentBlock(log);
  if (prev && prev.key === key) return prev;
  const now = Date.now();
  if (prev && !prev.endedAt) prev.endedAt = now;
  const block = { n: log.turns.length, round, turn, key, combatant, startedAt: now, endedAt: null, start: start ?? null, end: null, events: [] };
  log.turns.push(block);
  return block;
}

export function closeTurn(log, end) {
  const b = currentBlock(log);
  if (!b || b.endedAt) return b;
  b.endedAt = Date.now();
  b.end = end ?? null;
  return b;
}

export function addEvent(log, ev, { actorIsCurrent = true } = {}) {
  const block = currentBlock(log);
  ev.id = ++log.seq;
  ev.t = ev.t ?? Date.now();
  ev.round = block.round;
  ev.turn = block.n;
  if (!actorIsCurrent) ev.offTurn = true;
  block.events.push(ev);
  return ev;
}

export function allEvents(log) {
  return log.turns.flatMap(t => t.events);
}

export function findEvent(log, id) {
  for (const t of log.turns) {
    const e = t.events.find(x => x.id === id);
    if (e) return e;
  }
  return null;
}

export function removeEvent(log, id) {
  for (const t of log.turns) {
    const i = t.events.findIndex(x => x.id === id);
    if (i >= 0) { t.events.splice(i, 1); return true; }
  }
  return false;
}

export function lastEvent(log) {
  const b = currentBlock(log);
  return b?.events[b.events.length - 1] ?? null;
}

/**
 * Find the logged damage/healing roll that most plausibly caused a hit-point change.
 * - `exact`: a recent roll that explicitly listed this token as a target.
 * - `likely`: a very recent roll whose targets were unknown (so it could be this one).
 * Rolls that named other targets are never blamed for this change.
 */
export function findCause(log, tokenId, heal, { exactMs = 3 * 60 * 1000, likelyMs = 45 * 1000 } = {}) {
  const now = Date.now();
  let likely = null;
  for (let i = log.turns.length - 1; i >= Math.max(0, log.turns.length - 3); i--) {
    const evs = log.turns[i].events;
    for (let j = evs.length - 1; j >= 0; j--) {
      const e = evs[j];
      if (e.type !== "damage" || !!e.heal !== !!heal) continue;
      const age = now - e.t;
      const targets = e.targets ?? [];
      if (targets.some(t => t?.tokenId === tokenId) && age <= exactMs) return { e, likely: false };
      if (!targets.length && age <= likelyMs && !likely) likely = { e, likely: true };
    }
  }
  return likely;
}

export function walkRefs(obj, fn, seen = new Set()) {
  if (!obj || typeof obj !== "object" || seen.has(obj)) return;
  seen.add(obj);
  if (obj.kind === "ref") { fn(obj); return; }
  if (Array.isArray(obj)) { for (const x of obj) walkRefs(x, fn, seen); return; }
  for (const k of Object.keys(obj)) walkRefs(obj[k], fn, seen);
}
