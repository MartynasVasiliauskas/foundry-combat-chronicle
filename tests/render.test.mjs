import assert from "node:assert/strict";
import * as S from "../scripts/store.mjs";
import * as R from "../scripts/render.mjs";

const ref = (id, name, side, hidden = false) => ({ kind: "ref", id, tokenId: `t${id}`, name, hidden, side });
const thorin = ref("a", "Thorin", "party");
const goblin = ref("b", "Goblin Boss", "enemy");
const lurker = ref("c", "Shadow Lurker", "enemy", true);
const loc = (col, row, extra = {}) => ({ cell: { col, row }, elevation: 0, regions: [], near: null, ...extra });

const log = S.createLog({
  combatId: "c1",
  map: { id: "s1", name: "Goblin Cave", navName: null, grid: { size: 100, distance: 5, units: "ft" }, cols: 20, rows: 15, lighting: "dim (darkness 40%)", sceneNotes: null, places: [{ name: "North Door", where: "C9–C10, R1", gmOnly: false }, { name: "_Secret Lever", where: "C3, R4", gmOnly: true }] },
  system: {},
  rosterStart: [
    { ref: thorin, hp: { value: 30, max: 30, temp: 0 }, details: { ac: 18, speed: "30 ft", summary: "Dwarf Fighter 3" }, initiative: 15, loc: loc(2, 10), conditions: [] },
    { ref: goblin, hp: { value: 40, max: 40, temp: 0 }, details: { ac: 15, summary: "CR 1" }, initiative: 12, loc: loc(9, 3), conditions: [] },
    { ref: lurker, hp: { value: 20, max: 20, temp: 0 }, details: { ac: 14 }, initiative: 10, loc: loc(5, 5), conditions: [] }
  ]
});
S.openTurn(log, { round: 1, turn: 0, key: "r1-a", combatant: thorin, start: { loc: loc(2, 10), hp: { value: 30, max: 30, temp: 0 }, conditions: [], nearestEnemy: { ref: goblin, distance: 40 }, adjacentEnemies: [] } });
S.addEvent(log, { type: "target", actor: thorin, target: goblin, on: true });
S.addEvent(log, { type: "move", actor: thorin, from: loc(2, 10), to: loc(9, 4, { near: "North Door" }), distance: 35, cost: 40, action: "walk", adjacent: [goblin, lurker] });
S.addEvent(log, { type: "use", actor: thorin, item: { name: "Warhammer" }, activity: { name: "Attack" }, targets: [{ ref: goblin, ac: 15 }] });
S.addEvent(log, { type: "attack", actor: thorin, item: { name: "Warhammer" }, total: 24, natural: 20, advantage: 0, crit: true, fumble: false, targets: [{ ref: goblin, ac: 15, hit: true }] });
const dmg = S.addEvent(log, { type: "damage", actor: thorin, heal: false, total: 22, parts: [{ total: 22, type: "bludgeoning" }], crit: true, item: { name: "Warhammer" }, targets: [goblin] });
const found = S.findCause(log, "tb", false);
assert.ok(found && found.e.id === dmg.id && !found.likely, "exact cause found");
S.addEvent(log, { type: "hp", actor: null, target: goblin, before: { value: 40, max: 40, temp: 0 }, after: { value: 18, max: 40, temp: 0 }, bloodied: true, cause: { by: thorin, item: "Warhammer", likely: false } });
S.addEvent(log, { type: "attack", actor: lurker, item: { name: "Dagger" }, total: 17, natural: 12, targets: [{ ref: thorin, ac: 18, hit: false }], secret: true });
S.addEvent(log, { type: "move", actor: lurker, from: loc(5, 5), to: loc(6, 5), distance: 5, adjacent: [] });
S.openTurn(log, { round: 1, turn: 1, key: "r1-b", combatant: goblin });
S.addEvent(log, { type: "save", actor: thorin, label: "Wisdom", total: 9, natural: 6, dc: 13, success: false }, { actorIsCurrent: false });
S.addEvent(log, { type: "note", actor: null, text: "The ground shakes", highlight: true });
S.closeTurn(log, null);
log.outcome = { result: "victory", rounds: 1, durationMs: 600000, note: "Boss fled", final: [{ ref: thorin, state: "wounded", hp: { value: 25, max: 30, temp: 0 }, loc: loc(9, 4), conditions: [] }, { ref: lurker, state: "unhurt", hp: { value: 20, max: 20, temp: 0 }, loc: loc(6, 5), conditions: [] }] };
log.snapshots = { start: { path: "worlds/x/start.png", w: 1, h: 1 } };

const gm = R.renderMarkdown(log, R.makeCtx(log, { mode: "gm" }));
const share = R.renderMarkdown(log, R.makeCtx(log, { mode: "share" }));
const shareHidden = R.renderMarkdown(log, R.makeCtx(log, { mode: "share", includeHidden: true }));

assert.match(gm, /Shadow Lurker/);
assert.match(gm, /Secret Lever/);
assert.match(gm, /CRITICAL HIT/);
assert.match(gm, /Warhammer/);
assert.match(gm, /Goblin Cave/);
assert.match(gm, /difficult terrain, cost 40/);

assert.doesNotMatch(share, /Shadow Lurker/, "hidden creature name never leaks");
assert.doesNotMatch(share, /Secret Lever/, "GM-only place never leaks");
assert.doesNotMatch(share, /Dagger/, "secret attack never leaks");
assert.doesNotMatch(share, /40\/40|18\/40/, "exact enemy HP is hidden");
assert.match(share, /North Door/);
assert.match(share, /bloodied/);
assert.doesNotMatch(share, /Lurker|lurker/, "hidden creature fully absent");
assert.match(shareHidden, /Shadow Lurker/, "GM opt-in shows hidden");

const parts = R.buildPrompt(log, R.makeCtx(log, { mode: "share" }), { context: "Campaign: Test", style: "short" });
assert.equal(parts.length, 1);
assert.match(parts[0], /Campaign: Test/);
const small = R.buildPrompt(log, R.makeCtx(log, { mode: "share" }), { maxChars: 2000 });
assert.ok(small.length >= 1);
if (small.length > 1) assert.match(small[0], /Part 1 of/);
assert.ok(R.mdToHtml(gm).includes("<h1>"));
console.log(gm.slice(0, 1800));
console.log("\n----- SHARE (excerpt) -----\n" + share.split("\n").filter(l => /Unseen|Lurker|Battlefield|Named/.test(l)).join("\n"));
console.log("\nALL TESTS PASSED, prompt parts:", small.length);
