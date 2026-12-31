/**
 * Describes the scene (map) a fight takes place on: name, size, lighting, linked journal notes,
 * and named places (map notes, labelled drawings, named regions) converted to grid coordinates.
 * Any name starting with "_" or "!" is treated as GM-only and left out of shared exports.
 */
import { cellOf, gridOf } from "./geometry.mjs";

function boundsOf(shape) {
  if (!shape) return null;
  switch (shape.type) {
    case "rectangle": return { x1: shape.x, y1: shape.y, x2: shape.x + shape.width, y2: shape.y + shape.height };
    case "circle": return { x1: shape.x - shape.radius, y1: shape.y - shape.radius, x2: shape.x + shape.radius, y2: shape.y + shape.radius };
    case "ellipse": return { x1: shape.x - shape.radiusX, y1: shape.y - shape.radiusY, x2: shape.x + shape.radiusX, y2: shape.y + shape.radiusY };
    case "polygon": {
      const pts = shape.points ?? [];
      const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
      if (!xs.length) return null;
      return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    }
    default: return null;
  }
}

function whereOf(scene, b) {
  const a = cellOf(scene, { x: b.x1, y: b.y1 });
  const z = cellOf(scene, { x: Math.max(b.x1, b.x2 - 1), y: Math.max(b.y1, b.y2 - 1) });
  const cols = a.col === z.col ? `C${a.col}` : `C${a.col}–C${z.col}`;
  const rows = a.row === z.row ? `R${a.row}` : `R${a.row}–R${z.row}`;
  return `${cols}, ${rows}`;
}

function htmlToText(html) {
  const d = document.createElement("div");
  d.innerHTML = html ?? "";
  return (d.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function describeScene(scene) {
  if (!scene) return { id: null, name: "Unknown scene", places: [] };
  const g = gridOf(scene);
  const dims = scene.dimensions ?? {};
  const cols = dims.sceneWidth ? Math.round(dims.sceneWidth / g.size) : null;
  const rows = dims.sceneHeight ? Math.round(dims.sceneHeight / g.size) : null;

  const dark = scene.environment?.darknessLevel ?? scene.darkness ?? 0;
  let lighting = dark < 0.25 ? "bright" : dark < 0.6 ? "dim" : "dark";
  lighting += ` (darkness ${Math.round(dark * 100)}%)`;
  if (scene.environment?.globalLight?.enabled) lighting += ", global illumination on";

  let sceneNotes = null, sceneNotesPublic = false;
  try {
    const entry = scene.journal;
    if (entry) {
      const text = entry.pages.contents.filter(p => p.type === "text").map(p => htmlToText(p.text?.content)).filter(Boolean).join(" ");
      if (text) sceneNotes = text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
      sceneNotesPublic = (entry.ownership?.default ?? 0) >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    }
  } catch (_e) { /* journal is optional */ }

  const places = [];
  const add = (name, bounds) => {
    if (!name || !bounds) return;
    places.push({ name: String(name), where: whereOf(scene, bounds), gmOnly: /^[_!]/.test(String(name)) });
  };
  try {
    for (const n of scene.notes) add(n.label ?? n.text, { x1: n.x, y1: n.y, x2: n.x + 1, y2: n.y + 1 });
    for (const d of scene.drawings) {
      if (d.hidden || !d.text) continue;
      add(d.text, { x1: d.x, y1: d.y, x2: d.x + (d.shape?.width ?? 1), y2: d.y + (d.shape?.height ?? 1) });
    }
    for (const r of scene.regions) {
      if (!r.name || /^region$/i.test(r.name)) continue;
      const bs = r.shapes.map(boundsOf).filter(Boolean);
      if (!bs.length) continue;
      add(r.name, { x1: Math.min(...bs.map(b => b.x1)), y1: Math.min(...bs.map(b => b.y1)), x2: Math.max(...bs.map(b => b.x2)), y2: Math.max(...bs.map(b => b.y2)) });
    }
  } catch (err) {
    console.warn("combat-chronicle | Could not read scene places", err);
  }

  return {
    id: scene.id,
    name: scene.name,
    navName: scene.navName || null,
    grid: g,
    cols, rows,
    lighting,
    sceneNotes, sceneNotesPublic,
    gmDescription: null,
    background: scene.background?.src ?? null,
    places: places.slice(0, 40)
  };
}
