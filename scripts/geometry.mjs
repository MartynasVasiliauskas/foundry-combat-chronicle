/**
 * Geometry and reference helpers. Everything here reads Foundry documents but never mutates them.
 * Every Foundry field access is defensive: if a v14 field is missing we degrade instead of throwing.
 */

export const round1 = n => Math.round(n * 10) / 10;

export function gridOf(scene) {
  const g = scene?.grid ?? {};
  return { size: g.size || 100, distance: g.distance || 5, units: g.units || "ft" };
}

/** 1-based grid cell (col,row) of a scene-space point, relative to the playable scene rectangle. */
export function cellOf(scene, pt) {
  const { size } = gridOf(scene);
  const dims = scene?.dimensions;
  const ox = dims?.sceneX ?? 0;
  const oy = dims?.sceneY ?? 0;
  return {
    col: Math.floor((pt.x - ox) / size) + 1,
    row: Math.floor((pt.y - oy) / size) + 1
  };
}

/**
 * Range between two token documents, measured edge to edge on the grid.
 * Adjacent tokens are one grid unit apart (5 ft), matching 5e "within 5 feet".
 * Chebyshev metric: approximate (ignores the 5-10-5 diagonal option).
 */
export function rangeBetween(a, b) {
  const scene = a.parent ?? b.parent;
  const { size, distance } = gridOf(scene);
  const aw = (a.width || 1) * size;
  const ah = (a.height || 1) * size;
  const bw = (b.width || 1) * size;
  const bh = (b.height || 1) * size;
  const dx = Math.max(0, a.x - (b.x + bw), b.x - (a.x + aw));
  const dy = Math.max(0, a.y - (b.y + bh), b.y - (a.y + ah));
  const gapCells = Math.max(dx, dy) / size;
  const cells = Math.round(gapCells) + 1;
  return { cells, distance: round1(cells * distance), adjacent: gapCells < 0.5 };
}

export function sideOf(tokenDoc, actor) {
  const a = actor ?? tokenDoc?.actor;
  if (a?.hasPlayerOwner) return "party";
  const d = tokenDoc?.disposition ?? 0;
  if (d > 0) return "ally";
  if (d < 0) return "enemy";
  return "neutral";
}

const FRIENDLY = new Set(["party", "ally"]);
export const isFriendly = side => FRIENDLY.has(side);
export const isHostile = (a, b) =>
  (isFriendly(a) && b === "enemy") || (a === "enemy" && isFriendly(b));

/** A small JSON-safe reference to a combatant. `hidden` drives privacy redaction at export time. */
export function makeRef(combatant) {
  const token = combatant?.token;
  const actor = combatant?.actor;
  return {
    kind: "ref",
    id: combatant?.id ?? null,
    tokenId: combatant?.tokenId ?? token?.id ?? null,
    name: combatant?.name ?? token?.name ?? actor?.name ?? "Unknown",
    hidden: !!(combatant?.hidden || token?.hidden),
    side: sideOf(token, actor)
  };
}

export function plainRef(name) {
  return { kind: "ref", id: null, tokenId: null, name: name || "Unknown", hidden: false, side: "unknown" };
}

/**
 * Where is this token? Cell, named regions it stands in, and the nearest note/drawing label.
 * Region lookup only works when the GM is viewing that scene (it needs the canvas Region object).
 */
export function locate(scene, tokenDoc, pos) {
  const p = pos ?? { x: tokenDoc.x, y: tokenDoc.y, elevation: tokenDoc.elevation ?? 0 };
  const { size } = gridOf(scene);
  const cx = p.x + ((tokenDoc.width || 1) * size) / 2;
  const cy = p.y + ((tokenDoc.height || 1) * size) / 2;
  const elevation = p.elevation ?? tokenDoc.elevation ?? 0;

  const regions = [];
  for (const region of scene?.regions?.contents ?? []) {
    const name = region.name;
    if (!name || /^region$/i.test(name)) continue;
    try {
      if (region.object?.testPoint?.({ x: cx, y: cy }, elevation)) regions.push(name);
    } catch (_err) { /* region not drawn on this client */ }
  }

  let near = null;
  let best = 2.5 * size;
  const consider = (label, x, y) => {
    if (!label) return;
    const d = Math.hypot(cx - x, cy - y);
    if (d <= best) { best = d; near = label; }
  };
  for (const n of scene?.notes?.contents ?? []) consider(n.label ?? n.text, n.x, n.y);
  for (const d of scene?.drawings?.contents ?? []) {
    if (d.hidden || !d.text) continue;
    consider(d.text, d.x + (d.shape?.width ?? 0) / 2, d.y + (d.shape?.height ?? 0) / 2);
  }

  return { cell: cellOf(scene, p), elevation, regions, near };
}
