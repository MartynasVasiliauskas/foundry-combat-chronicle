/**
 * Map snapshots: a PNG of the battlefield with grid coordinates and combatant markers,
 * uploaded to the world's data folder and referenced from the log.
 *
 * Why not canvas.app.renderer.extract? Because it captures the user's current viewport, fog, UI
 * and zoom. We draw a clean, deterministic top-down picture from the scene background instead,
 * so Claude sees the same C/R coordinates that appear in the log.
 */
import { MODULE_ID } from "./constants.mjs";
import { gridOf } from "./geometry.mjs";

const MAX_SIDE = 1600;
const COLORS = { party: "#2f9e44", ally: "#1c7ed6", enemy: "#e03131", neutral: "#adb5bd", unknown: "#adb5bd" };

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

export async function takeSnapshot(log, scene, tokens, label) {
  const dims = scene.dimensions;
  const { size } = gridOf(scene);
  const sx = dims.sceneX, sy = dims.sceneY, sw = dims.sceneWidth, sh = dims.sceneHeight;
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const W = Math.round(sw * scale), H = Math.round(sh * scale);
  const cell = size * scale;

  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1b1b1b";
  ctx.fillRect(0, 0, W, H);

  const bg = scene.background?.src;
  if (bg) {
    try {
      const img = await loadImage(bg);
      const k = (img.naturalWidth || dims.width) / dims.width;
      ctx.drawImage(img, sx * k, sy * k, sw * k, sh * k, 0, 0, W, H);
    } catch (err) {
      console.warn(`${MODULE_ID} | Map image unavailable for snapshot`, err);
    }
  }

  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.beginPath();
  for (let x = 0; x <= W + 1; x += cell) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, H); }
  for (let y = 0; y <= H + 1; y += cell) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(W, Math.round(y) + 0.5); }
  ctx.stroke();

  const fs = Math.max(9, Math.min(14, cell * 0.28));
  ctx.font = `${fs}px sans-serif`;
  ctx.textBaseline = "top";
  const tag = (txt, x, y) => {
    const w = ctx.measureText(txt).width + 4;
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(x, y, w, fs + 3);
    ctx.fillStyle = "#fff";
    ctx.fillText(txt, x + 2, y + 1);
  };
  const cols = Math.ceil(sw / size), rows = Math.ceil(sh / size);
  for (let c = 0; c < cols; c++) tag(String(c + 1), c * cell + 1, 1);
  for (let r = 1; r < rows; r++) tag(String(r + 1), 1, r * cell + 1);

  for (const t of tokens) {
    const tw = (t.width || 1) * cell, th = (t.height || 1) * cell;
    const x = (t.x - sx) * scale, y = (t.y - sy) * scale;
    ctx.fillStyle = `${COLORS[t.side] ?? COLORS.unknown}cc`;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x + tw / 2, y + th / 2, tw / 2 - 2, th / 2 - 2, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${Math.max(10, fs + 1)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t.label, x + tw / 2, y + th / 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `${fs}px sans-serif`;
  }

  const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("Canvas export failed");
  const name = `${log.id}-${label}.png`.replace(/[^\w.-]/g, "_");
  const FP = foundry.applications.apps.FilePicker.implementation;
  const dir = `modules/${MODULE_ID}-data`;
  const base = "worlds/" + game.world.id + "/combat-chronicle";
  try { await FP.createDirectory("data", base, {}); } catch (_e) { /* exists */ }
  const file = new File([blob], name, { type: "image/png" });
  const res = await FP.upload("data", base, file, {}, { notify: false });
  if (!res?.path) throw new Error("Upload failed");
  return { path: res.path, w: W, h: H, dir };
}
