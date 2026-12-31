/**
 * The recorder: listens to Foundry + dnd5e events on the active GM's client and appends them to
 * the combat log. Only ONE client records (the active GM). Players' actions reach the GM through
 * normal Foundry replication (chat messages, token movement, targeting), so no sockets are needed.
 *
 * Everything that reads a Foundry field is defensive: if a field is missing we record less, never throw.
 */
import { MODULE_ID, SETTINGS } from "./constants.mjs";
import * as S from "./store.mjs";
import { locate, makeRef, plainRef, rangeBetween, gridOf, round1 } from "./geometry.mjs";
import { adjacentHostiles, computeOutcome, conditionsOf, finalEntry, hpOf, rosterEntry, stateOf } from "./actors.mjs";
import { describeScene } from "./sceneinfo.mjs";
import { takeSnapshot } from "./snapshot.mjs";
import { createJournal } from "./journal.mjs";

/* -------------------------------------------- */
/*  State                                        */
/* -------------------------------------------- */

/** combatId -> log. The in-progress logs, persisted in a world setting. */
export const logs = new Map();
const hpCache = new Map();
const listeners = new Set();
let saveTimer = null;

const gm = () => !!game.user?.isActiveGM;
const setting = key => game.settings.get(MODULE_ID, key);
const debug = (...a) => { if (game.settings.get(MODULE_ID, SETTINGS.DEBUG)) console.log(`${MODULE_ID} |`, ...a); };
const safe = (fn, fallback = null) => { try { return fn(); } catch (err) { debug("recovered from", err); return fallback; } };

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = () => { for (const fn of listeners) { try { fn(); } catch (_e) { /* UI only */ } } };

export function save() {
  notify();
  if (!gm()) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 800);
}

export async function flush() {
  if (!gm()) return;
  try {
    await game.settings.set(MODULE_ID, SETTINGS.ACTIVE_LOGS, JSON.stringify(Object.fromEntries(logs)));
  } catch (err) {
    console.error(`${MODULE_ID} | Could not save the in-progress log`, err);
  }
}

export function reload() {
  try {
    const obj = JSON.parse(setting(SETTINGS.ACTIVE_LOGS) || "{}");
    logs.clear();
    for (const [k, v] of Object.entries(obj)) logs.set(k, v);
  } catch (err) {
    console.warn(`${MODULE_ID} | Stored logs could not be read`, err);
  }
  notify();
}

export const logFor = combatId => logs.get(combatId) ?? null;
export const isRecording = combatId => logs.get(combatId)?.status === "recording";

/* -------------------------------------------- */
/*  Lookups                                      */
/* -------------------------------------------- */

function recordingCombats() {
  const out = [];
  for (const [id, log] of logs) {
    if (log.status !== "recording") continue;
    const combat = game.combats.get(id);
    if (combat) out.push(combat);
  }
  return out;
}

function combatantByToken(tokenId) {
  if (!tokenId) return null;
  for (const combat of recordingCombats()) {
    const c = combat.combatants.find(x => x.tokenId === tokenId);
    if (c) return { combat, c };
  }
  return null;
}

function combatantsByActor(actor) {
  const out = [];
  if (!actor) return out;
  for (const combat of recordingCombats()) {
    for (const c of combat.combatants) if (c.actor && (c.actor === actor || c.actor.uuid === actor.uuid)) out.push({ combat, c });
  }
  return out;
}

function resolveSpeaker(sp = {}) {
  for (const combat of recordingCombats()) {
    const c = (sp.token && combat.combatants.find(x => x.tokenId === sp.token))
      || (sp.actor && combat.combatants.find(x => x.actorId === sp.actor));
    if (c) return { combat, c };
  }
  return null;
}

function refForUuid(combat, uuid, name) {
  const c = combat.combatants.find(x => x.actor?.uuid === uuid || x.token?.uuid === uuid);
  return c ? makeRef(c) : plainRef(name);
}

/** Add an event to the combat's log, unless recording is paused. */
function rec(combat, ev) {
  const log = logs.get(combat?.id);
  if (!log || log.paused || log.status !== "recording") return null;
  const current = combat.combatant;
  const actorIsCurrent = !combat.started || !ev.actor?.id || !current || ev.actor.id === current.id;
  const out = S.addEvent(log, ev, { actorIsCurrent });
  save();
  return out;
}

/* -------------------------------------------- */
/*  Starting, turns, finishing                   */
/* -------------------------------------------- */

const sceneOf = combat => combat?.scene ?? game.scenes.viewed ?? null;
const rosterOf = combat => combat.combatants.filter(c => c.token).map(c => safe(() => rosterEntry(combat, c))).filter(Boolean);
const seedHp = combat => { for (const c of combat.combatants) { const h = hpOf(c.actor); if (h) hpCache.set(c.id, h); } };

function positions(combat) {
  return combat.combatants.filter(c => c.token && !c.isDefeated).map(c => ({
    ref: makeRef(c),
    loc: safe(() => locate(c.token.parent, c.token)),
    hp: hpOf(c.actor),
    conditions: conditionsOf(c.actor)
  }));
}

export function startLog(combat) {
  if (!gm()) return null;
  const existing = logs.get(combat.id);
  if (existing?.status === "recording") return existing;
  const log = S.createLog({
    combatId: combat.id,
    map: describeScene(sceneOf(combat)),
    system: { foundry: game.version, dnd5e: game.system?.version, world: game.world?.title },
    rosterStart: rosterOf(combat)
  });
  logs.set(combat.id, log);
  seedHp(combat);
  save();
  if (combat.started) syncTurn(combat);
  return log;
}

export function syncTurn(combat) {
  if (!gm() || !combat?.started) return;
  let log = logs.get(combat.id);
  if (!log) {
    if (!setting(SETTINGS.AUTO_START)) return;
    log = startLog(combat);
    if (!log) return;
  }
  if (log.status !== "recording") return;
  const c = combat.combatant;
  if (!c) return;

  const scene = sceneOf(combat);
  if (scene?.id && log.map?.id && scene.id !== log.map.id && S.currentBlock(log).n > 0) {
    const map = describeScene(scene);
    log.map = { ...map, places: map.places };
    rec(combat, { type: "map_change", actor: null, map: { id: map.id, name: map.name } });
    snapshot(combat, `round-${combat.round}-map`);
  }

  const key = `r${combat.round}-${c.id}`;
  const prev = S.currentBlock(log);
  if (prev.key === key) return;

  if (prev.n > 0) {
    const pc = combat.combatants.get(prev.combatant?.id);
    S.closeTurn(log, pc ? safe(() => stateOf(combat, pc)) : null);
  }
  const first = !log.turns.some(t => t.n > 0);
  const roundNew = !log.turns.some(t => t.n > 0 && t.round === combat.round);
  const block = S.openTurn(log, { round: combat.round, turn: combat.turn, key, combatant: makeRef(c), start: safe(() => stateOf(combat, c)) });
  if (roundNew) block.roundStart = positions(combat);
  if (first) {
    log.roster.start = rosterOf(combat);
    log.map = describeScene(scene);
    seedHp(combat);
    snapshot(combat, "start");
  }
  save();
}

export async function snapshot(combat, label) {
  if (!gm() || !setting(SETTINGS.SNAPSHOTS)) return null;
  const log = logs.get(combat?.id);
  const scene = sceneOf(combat);
  if (!log || !scene) return null;
  try {
    const used = new Map();
    const legend = [];
    const tokens = combat.combatants
      .filter(c => c.token && !c.hidden && !c.token.hidden && !c.isDefeated && c.token.parent?.id === scene.id)
      .map(c => {
        const words = c.name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean);
        let abbr = (words.length > 1 ? words.map(w => w[0]).join("") : (words[0] ?? "?").slice(0, 3)).toUpperCase().slice(0, 3);
        const n = (used.get(abbr) ?? 0) + 1;
        used.set(abbr, n);
        if (n > 1) abbr = `${abbr}${n}`;
        const side = makeRef(c).side;
        legend.push({ label: abbr, name: c.name, side });
        return { x: c.token.x, y: c.token.y, width: c.token.width, height: c.token.height, side, label: abbr };
      });
    const res = await takeSnapshot(log, scene, tokens, label);
    log.snapshots[label] = { path: res.path, w: res.w, h: res.h, legend, round: combat.round };
    save();
    return res;
  } catch (err) {
    console.warn(`${MODULE_ID} | Map snapshot failed`, err);
    ui.notifications?.warn("Combat Chronicle: could not save the map snapshot (see console).");
    return null;
  }
}

/** Finish a log: closes the last turn, computes the outcome, writes the journal, removes it from the active list. */
export async function finishLog(combatId, { combat = game.combats.get(combatId), note } = {}) {
  const log = logs.get(combatId);
  if (!log || log.status === "finished") return null;
  if (!gm()) return null;
  if (!log.turns.some(t => t.n > 0)) {
    logs.delete(combatId);
    save();
    ui.notifications?.info("Combat Chronicle: nothing was recorded (the combat never started), so no journal was made.");
    return null;
  }
  const cur = S.currentBlock(log);
  const cc = combat?.combatants.get(cur.combatant?.id);
  S.closeTurn(log, cc && combat ? safe(() => stateOf(combat, cc)) : null);
  if (combat) await snapshot(combat, "end");
  log.endedAt = Date.now();
  log.status = "finished";
  log.roster.end = combat ? combat.combatants.filter(c => c.token).map(c => safe(() => finalEntry(c))).filter(Boolean) : (log.roster.start ?? []).map(e => ({ ref: e.ref, state: "unknown", hp: e.hp, loc: e.loc, conditions: e.conditions }));
  log.outcome = {
    result: combat ? safe(() => computeOutcome(combat), "unresolved") : "unresolved",
    rounds: combat?.round ?? Math.max(0, ...log.turns.map(t => t.round)),
    durationMs: log.endedAt - log.startedAt,
    note: note ?? log.outcomeNote ?? "",
    final: log.roster.end
  };
  try {
    log.journalId = await createJournal(log);
    ui.notifications?.info("Combat Chronicle: the combat was saved to a journal entry.");
  } catch (err) {
    console.error(`${MODULE_ID} | Could not create the journal`, err);
    ui.notifications?.error("Combat Chronicle: the journal could not be created. The log is kept in the panel.");
    logs.set(combatId, log);
    save();
    return log;
  }
  logs.delete(combatId);
  for (const c of combat?.combatants ?? []) hpCache.delete(c.id);
  save();
  await flush();
  return log;
}

/* -------------------------------------------- */
/*  Movement                                     */
/* -------------------------------------------- */

const num = v => (typeof v === "number" && Number.isFinite(v) ? v : null);

function measure(scene, o, d) {
  try {
    if (canvas?.scene?.id === scene.id && canvas.grid?.measurePath) {
      const m = canvas.grid.measurePath([{ x: o.x, y: o.y }, { x: d.x, y: d.y }]);
      return { distance: num(m.distance), cost: num(m.cost) };
    }
  } catch (_e) { /* fall through */ }
  const { size, distance } = gridOf(scene);
  const cells = Math.max(Math.abs(d.x - o.x), Math.abs(d.y - o.y)) / size;
  return { distance: round1(cells * distance), cost: null };
}

function onMove(tokenDoc, movement) {
  if (!gm()) return;
  const hit = combatantByToken(tokenDoc?.id);
  if (!hit || !hit.combat.started) return;
  const { combat, c } = hit;
  const scene = tokenDoc.parent;
  if (!scene) return;
  const o = movement?.origin ?? {};
  const d = movement?.destination ?? {};
  if (o.x == null || d.x == null) return;
  if (o.x === d.x && o.y === d.y && (o.elevation ?? 0) === (d.elevation ?? 0)) return;

  const passed = movement.passed ?? {};
  let distance = num(passed.distance);
  let cost = num(passed.cost);
  if (distance == null) ({ distance, cost } = measure(scene, o, d));
  distance = distance != null ? round1(distance) : null;
  cost = cost != null ? round1(cost) : null;

  const actor = makeRef(c);
  const undo = movement.method === "undo";
  const action = d.action ?? movement.action ?? "walk";
  const log = logs.get(combat.id);
  const last = log && S.lastEvent(log);

  const to = locate(scene, tokenDoc, { x: d.x, y: d.y, elevation: d.elevation ?? tokenDoc.elevation });
  const adjacent = safe(() => adjacentHostiles(combat, c).map(r => r.ref), []);

  if (!undo && last?.type === "move" && !last.undo && last.actor?.tokenId === actor.tokenId && Date.now() - last.t < 90000 && last.moveId !== undefined) {
    if (movement.id && last.moveId === movement.id) {
      last.distance = distance ?? last.distance;
      last.cost = cost ?? last.cost;
    } else {
      last.distance = distance != null && last.distance != null ? round1(last.distance + distance) : last.distance ?? distance;
      last.cost = cost != null && last.cost != null ? round1(last.cost + cost) : last.cost ?? cost;
      last.moveId = movement.id ?? null;
    }
    last.to = to;
    last.adjacent = adjacent;
    save();
    return;
  }

  rec(combat, {
    type: "move",
    actor,
    from: locate(scene, tokenDoc, { x: o.x, y: o.y, elevation: o.elevation ?? 0 }),
    to,
    distance,
    cost,
    action,
    teleport: !!(movement.teleport ?? d.teleport),
    forced: !!(movement.forced ?? d.forced),
    undo,
    adjacent,
    moveId: movement.id ?? null
  });
}

/* -------------------------------------------- */
/*  Targeting                                    */
/* -------------------------------------------- */

function attackerFor(user, combat) {
  const cur = combat.combatant;
  if (user.isGM) return cur ?? null;
  if (cur?.players?.some(u => u.id === user.id)) return cur;
  return combat.combatants.find(c => c.players?.some(u => u.id === user.id)) ?? cur ?? null;
}

/**
 * targetToken fires only on the client that clicked. Players' clicks therefore reach the GM
 * through this socket message; the active GM handles them in onTarget like its own.
 */
const SOCKET = `module.${MODULE_ID}`;

export function registerSocket() {
  game.socket?.on(SOCKET, data => {
    if (!gm() || data?.kind !== "target") return;
    const user = game.users.get(data.userId);
    if (user) onTarget(user, { id: data.tokenId }, !!data.targeted);
  });
}

export function relayTarget(user, token, targeted) {
  if (!user || user.isGM || user.id !== game.user?.id) return;
  game.socket?.emit(SOCKET, { kind: "target", userId: user.id, tokenId: token?.document?.id ?? token?.id, targeted: !!targeted });
}

function onTarget(user, token, targeted) {
  if (!gm() || !targeted) return;
  const hit = combatantByToken(token?.document?.id ?? token?.id);
  if (!hit || !hit.combat.started) return;
  const { combat, c } = hit;
  const attacker = attackerFor(user, combat);
  if (!attacker) return;
  const actor = makeRef(attacker);
  const target = makeRef(c);
  const log = logs.get(combat.id);
  const last = log && S.lastEvent(log);
  if (last?.type === "target" && last.actor?.id === actor.id && last.target?.id === target.id && Date.now() - last.t < 3000) return;
  rec(combat, { type: "target", actor, target, on: true, by: user.name });
}

/* -------------------------------------------- */
/*  Chat messages: attacks, damage, saves, ...   */
/* -------------------------------------------- */

const isSecret = m => !!(m.blind || (m.whisper?.length ?? 0) > 0);
const htmlText = html => { const d = document.createElement("div"); d.innerHTML = html ?? ""; return (d.textContent ?? "").replace(/\s+/g, " ").trim(); };
const naturalOf = r => safe(() => r.d20?.total ?? null);
const advOf = r => safe(() => (r.hasAdvantage ? 1 : r.hasDisadvantage ? -1 : 0), 0);

function itemInfo(f, message) {
  const uuid = f.item?.uuid;
  const doc = uuid ? safe(() => fromUuidSync(uuid)) : null;
  let name = doc?.name ?? f.item?.data?.name ?? null;
  if (!name && message?.flavor) name = message.flavor.split(" - ")[0];
  return { name: name ?? "an ability", type: f.item?.type ?? doc?.type ?? null, id: f.item?.id ?? null };
}

function activityInfo(f) {
  const item = f.item?.uuid ? safe(() => fromUuidSync(f.item.uuid)) : null;
  const act = item?.system?.activities?.get?.(f.activity?.id);
  return { name: act?.name ?? null, type: f.activity?.type ?? null, activation: act?.activation?.type ?? null };
}

function targetsOf(combat, f) {
  return (f.targets ?? []).map(t => ({ ref: refForUuid(combat, t.uuid, t.name), ac: t.ac ?? null }));
}

const HEAL_TYPES = () => new Set(Object.keys(CONFIG.DND5E?.healingTypes ?? { healing: 1, temphp: 1 }));

function abilityLabel(id) { return CONFIG.DND5E?.abilities?.[id]?.label ?? id ?? null; }

function recordUse(ctx, message, f) {
  const { combat, c } = ctx;
  const act = activityInfo(f);
  rec(combat, {
    type: "use",
    actor: makeRef(c),
    item: itemInfo(f, message),
    activity: { name: act.name, type: act.type },
    spellLevel: message.system?.spellLevel ?? null,
    scaling: message.system?.scaling ?? 0,
    reaction: act.activation === "reaction",
    targets: targetsOf(combat, f),
    secret: isSecret(message) || undefined
  });
}

function recordRoll(ctx, message, f) {
  const { combat, c } = ctx;
  const actor = makeRef(c);
  const rolls = message.rolls ?? [];
  const r0 = rolls[0];
  if (!r0) return;
  const secret = isSecret(message) || undefined;
  let type = f.roll?.type;
  if (type === "concentration") type = "save";

  switch (type) {
    case "attack": {
      const crit = !!safe(() => r0.isCritical);
      const fumble = !!safe(() => r0.isFumble);
      const targets = targetsOf(combat, f).map(t => ({
        ...t,
        hit: crit ? true : fumble ? false : t.ac != null ? r0.total >= t.ac : null
      }));
      rec(combat, { type: "attack", actor, item: itemInfo(f, message), total: r0.total, natural: naturalOf(r0), advantage: advOf(r0), crit, fumble, targets, secret });
      break;
    }
    case "damage":
    case "healing": {
      const heals = HEAL_TYPES();
      const heal = type === "healing" || (rolls.length > 0 && rolls.every(r => heals.has(r.options?.type)));
      const parts = rolls.map(r => ({ total: r.total, type: r.options?.type ?? null }));
      rec(combat, {
        type: "damage", actor, heal,
        total: rolls.reduce((a, r) => a + (r.total ?? 0), 0),
        parts,
        crit: rolls.some(r => safe(() => r.isCritical)),
        item: itemInfo(f, message),
        targets: targetsOf(combat, f).map(t => t.ref),
        secret
      });
      break;
    }
    case "save": {
      const dc = num(r0.options?.target);
      const concentration = !!(f.roll?.type === "concentration" || r0.options?.isConcentration);
      rec(combat, {
        type: "save", actor, concentration,
        label: concentration ? "Concentration" : abilityLabel(f.roll?.ability),
        total: r0.total, natural: naturalOf(r0), advantage: advOf(r0), dc,
        success: dc != null ? r0.total >= dc : null,
        secret
      });
      break;
    }
    case "ability":
    case "skill":
    case "tool": {
      const skill = f.roll?.skillId ? CONFIG.DND5E?.skills?.[f.roll.skillId]?.label : null;
      const tool = f.roll?.toolId ? safe(() => CONFIG.DND5E?.tools?.[f.roll.toolId]?.id ?? f.roll.toolId) : null;
      const dc = num(r0.options?.target);
      rec(combat, {
        type: "check", actor,
        label: skill ?? tool ?? abilityLabel(f.roll?.ability),
        total: r0.total, natural: naturalOf(r0), advantage: advOf(r0), dc,
        success: dc != null ? r0.total >= dc : null,
        secret
      });
      break;
    }
    case "death": {
      const ev = rec(combat, { type: "death_save", actor, total: r0.total, natural: naturalOf(r0), secret });
      if (ev) setTimeout(() => {
        const d = c.actor?.system?.attributes?.death;
        if (d) { ev.tally = { success: d.success ?? 0, failure: d.failure ?? 0 }; save(); }
      }, 500);
      break;
    }
    default:
      // hit dice, hit points, generic utility rolls: keep as a plain roll
      rec(combat, { type: "roll", actor, total: r0.total, formula: r0.formula, flavor: message.flavor || null, secret });
  }
}

function onMessage(message) {
  if (!gm()) return;
  const ctx = resolveSpeaker(message.speaker);
  if (!ctx) return;
  const f = message.flags?.dnd5e ?? {};

  if (message.type === "usage" || f.messageType === "usage") return recordUse(ctx, message, f);
  if (f.roll?.type) return recordRoll(ctx, message, f);

  if (message.rolls?.length) {
    const r0 = message.rolls[0];
    return void rec(ctx.combat, { type: "roll", actor: makeRef(ctx.c), total: r0.total, formula: r0.formula, flavor: message.flavor || null, secret: isSecret(message) || undefined });
  }

  const styles = CONST.CHAT_MESSAGE_STYLES ?? {};
  const style = message.style;
  if ((style === styles.IC || style === styles.EMOTE) && !isSecret(message)) {
    const text = htmlText(message.content).slice(0, 280);
    if (text) rec(ctx.combat, { type: "say", actor: makeRef(ctx.c), text, emote: style === styles.EMOTE });
  }
}

/* -------------------------------------------- */
/*  Hit points, conditions, combatant state      */
/* -------------------------------------------- */

function checkHp(combat, c) {
  const log = logs.get(combat.id);
  if (!log || log.status !== "recording") return;
  const now = hpOf(c.actor);
  if (!now) return;
  const before = hpCache.get(c.id);
  hpCache.set(c.id, now);
  if (!before) return;
  if (before.value === now.value && before.temp === now.temp) return;
  const delta = now.value - before.value + (now.temp - before.temp);
  const found = S.findCause(log, c.tokenId, delta > 0);
  rec(combat, {
    type: "hp",
    actor: null,
    target: makeRef(c),
    before, after: now,
    down: before.value > 0 && now.value <= 0,
    revived: before.value <= 0 && now.value > 0,
    bloodied: now.value > 0 && now.value <= now.max / 2 && before.value > before.max / 2,
    cause: found ? { by: found.e.actor ?? null, item: found.e.item?.name ?? null, likely: found.likely, eventId: found.e.id } : null
  });
}

function statusLabel(id) {
  const cfg = CONFIG.statusEffects?.find(s => s.id === id);
  return game.i18n.localize(cfg?.name ?? id);
}

function onEffect(effect, on) {
  if (!gm()) return;
  const actor = effect.parent;
  if (!(actor instanceof Actor) || !effect.statuses?.size) return;
  const conc = CONFIG.specialStatusEffects?.CONCENTRATING ?? "concentrating";
  for (const { combat, c } of combatantsByActor(actor)) {
    if (!combat.started) continue;
    for (const id of effect.statuses) {
      if (id === conc) {
        rec(combat, { type: "condition", actor: makeRef(c), name: "Concentrating", on, concentration: true, source: String(effect.name ?? "").replace(/^[^:]+:\s*/, "") || null });
      } else {
        rec(combat, { type: "condition", actor: makeRef(c), name: statusLabel(id), on });
      }
    }
  }
}

function onUpdateActor(actor, changes) {
  if (!gm()) return;
  const hpChanged = foundry.utils.hasProperty(changes, "system.attributes.hp");
  const slots = changes?.system?.spells;
  if (!hpChanged && !slots) return;
  for (const { combat, c } of combatantsByActor(actor)) {
    if (hpChanged) checkHp(combat, c);
    if (slots && combat.started) {
      for (const k of Object.keys(slots)) {
        const slot = actor.system?.spells?.[k];
        if (!slot || slot.max == null || (slots[k]?.value === undefined && slots[k]?.override === undefined)) continue;
        const label = k === "pact" ? "pact magic slots" : `level ${slot.level ?? k.replace(/\D/g, "")} spell slots`;
        rec(combat, { type: "resource", actor: makeRef(c), label, value: slot.value, max: slot.max });
      }
    }
  }
}

function onUpdateToken(token, changes) {
  if (!gm()) return;
  const hit = combatantByToken(token.id);
  if (!hit) return;
  if (foundry.utils.hasProperty(changes, "delta.system.attributes.hp")) checkHp(hit.combat, hit.c);
  if ("hidden" in changes && hit.combat.started) rec(hit.combat, { type: "reveal", actor: makeRef(hit.c), on: !changes.hidden });
}

function onUpdateItem(item, changes) {
  if (!gm() || !(item.parent instanceof Actor) || !foundry.utils.hasProperty(changes, "system.uses")) return;
  const uses = item.system?.uses;
  if (!uses?.max) return;
  for (const { combat, c } of combatantsByActor(item.parent)) {
    if (combat.started) rec(combat, { type: "resource", actor: makeRef(c), label: item.name, value: uses.value ?? null, max: Number(uses.max) || null });
  }
}

function onUpdateCombatant(c, changes) {
  if (!gm() || !logs.has(c.parent?.id)) return;
  const combat = c.parent;
  if ("initiative" in changes && changes.initiative != null) rec(combat, { type: "initiative", actor: makeRef(c), value: changes.initiative });
  if ("defeated" in changes && combat.started) rec(combat, { type: "defeated", actor: makeRef(c), on: !!changes.defeated });
  if ("hidden" in changes && combat.started) rec(combat, { type: "reveal", actor: makeRef(c), on: !changes.hidden });
}

function onCreateCombatant(c) {
  if (!gm() || !logs.has(c.parent?.id)) return;
  const combat = c.parent;
  const h = hpOf(c.actor);
  if (h) hpCache.set(c.id, h);
  if (combat.started) rec(combat, { type: "join", actor: makeRef(c), loc: c.token ? safe(() => locate(c.token.parent, c.token)) : null });
}

function onDeleteCombatant(c) {
  if (!gm() || !logs.has(c.parent?.id)) return;
  if (c.parent.started) rec(c.parent, { type: "leave", actor: makeRef(c) });
  hpCache.delete(c.id);
}

/* -------------------------------------------- */
/*  Hook registration                            */
/* -------------------------------------------- */

export function registerRecorderHooks() {
  Hooks.on("createCombat", combat => { if (gm() && setting(SETTINGS.AUTO_START)) startLog(combat); });
  Hooks.on("updateCombat", (combat, changes) => {
    if (!gm()) return;
    if ("round" in changes || "turn" in changes || "started" in changes) syncTurn(combat);
  });
  Hooks.on("deleteCombat", combat => { if (gm() && logs.has(combat.id)) finishLog(combat.id, { combat }); });
  Hooks.on("createCombatant", onCreateCombatant);
  Hooks.on("updateCombatant", onUpdateCombatant);
  Hooks.on("deleteCombatant", onDeleteCombatant);

  Hooks.on("moveToken", onMove);
  Hooks.on("targetToken", (user, token, targeted) => {
    if (gm()) onTarget(user, token, targeted);
    else relayTarget(user, token, targeted);
  });
  Hooks.on("createChatMessage", onMessage);

  Hooks.on("updateActor", onUpdateActor);
  Hooks.on("updateToken", onUpdateToken);
  Hooks.on("updateItem", onUpdateItem);
  Hooks.on("createActiveEffect", effect => onEffect(effect, true));
  Hooks.on("deleteActiveEffect", effect => onEffect(effect, false));

  Hooks.on("updateSetting", s => {
    if (s.key === `${MODULE_ID}.${SETTINGS.ACTIVE_LOGS}` && !gm()) reload();
  });
}

/** On world load: pick up logs that were in progress, and close the ones whose combat no longer exists. */
export async function resume() {
  reload();
  if (!gm()) return;
  for (const [id, log] of [...logs]) {
    const combat = game.combats.get(id);
    if (combat) { seedHp(combat); continue; }
    if (log.status === "recording") await finishLog(id, { combat: null, note: "The combat was removed while the world was closed." });
  }
}

/* -------------------------------------------- */
/*  Manual additions (used by the GM panel)      */
/* -------------------------------------------- */

export function addNote(log, text, { highlight = false } = {}) {
  const ev = S.addEvent(log, { type: "note", actor: null, text, highlight: highlight || undefined });
  save();
  return ev;
}
