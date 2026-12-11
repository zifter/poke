// Полоса номера: различение перепечаток с одинаковой иллюстрацией по нижней полосе карты (номер, код и символ
// сета, редкость, год) — сверкой с кандидатами каталога, без распознавания букв. Индекс strip.json (tools/build_strip.py)
// хранит хэш полосы только для карт, у которых в каталоге есть похожая иллюстрация (их и путает сверка по картинке).
// Код полосы: выпрямленная полоса → яркость клеток сетки, нормированная по полосе, 4 бита на клетку; расстояние —
// средний квадрат разности (это 2·(1 − корреляция) с точностью до квантования). Совпадение с Python —
// tools/test_numstrip.py. Работает и в Node: только массивы.

import { level, gridCells, pickScale } from './embed.js';

// Кандидаты в пределах NEAR от лучшего (как VIS.near в core.js) считаются ничьей по картинке.
export const NEAR = 8;
// Поиск выравнивания полосы: рамка детектора (после refineEdges — доли процента, но бывает и 1–5%) неточна, а полоса узкая и текст мелкий —
// без поиска сдвигов сверка ломается. Сначала грубая сетка сдвигов и масштабов, затем уточнение вокруг лучших.
const range = (a, b, st) => { const out = []; for (let v = a; v <= b + 1e-9; v += st) out.push(+v.toFixed(4)); return out; };
export const COARSE = [];
for (const sc of [0.96, 1, 1.04]) for (const dy of range(-0.04, 0.04, 0.01)) for (const dx of range(-0.03, 0.03, 0.015)) COARSE.push([dx, dy, sc]);
const FINE = [];
for (const sc of [-0.013, 0, 0.013]) for (const dy of [-0.005, 0, 0.005]) for (const dx of [-0.0075, 0, 0.0075]) FINE.push([dx, dy, sc]);

/** Индекс из JSON build_strip.py. */
export function parseStrip(json) {
  const raw = Uint8Array.from(atob(json.h), ch => ch.charCodeAt(0));
  const [gw, gh] = json.grid, n = gw * gh, bytes = Math.ceil(n / 2), codes = new Uint8Array(json.ids.length * n);
  for (let k = 0; k < json.ids.length; k++) for (let i = 0; i < n; i++) codes[k * n + i] = (raw[k * bytes + (i >> 1)] >> ((i & 1) * 4)) & 15;
  return { grid: json.grid, sub: json.sub, inset: json.inset, n, codes, pos: new Map(json.ids.map((id, i) => [id, i])) };
}

/** Код полосы из средних цветов клеток (как strip_bits в tools/build_strip.py): 0..15 на клетку. */
export function stripBits(cells, gw, gh) {
  const n = gw * gh, L = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) { L[i] = (cells[i * 3] + cells[i * 3 + 1] + cells[i * 3 + 2]) / 3; m += L[i]; }
  m /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (L[i] - m) ** 2;
  sd = Math.sqrt(sd / n) + 4;
  const q = new Uint8Array(n);
  for (let i = 0; i < n; i++) q[i] = Math.max(0, Math.min(15, Math.floor((L[i] - m) / sd * 3 + 8)));
  return q;
}

/** Коды полосы карты по четырёхугольнику для заданных сдвигов [dx, dy, масштаб]. img — пиксели фото, cache — Map уровней. */
export function stripHashes(S, img, quad, cache = new Map(), offsets = COARSE) {
  const s = pickScale(S, quad), lv = level(img, s, cache);
  return offsets.map(([dx, dy, sc]) => stripBits(gridCells(S, lv, s, quad, dx, dy, sc), S.grid[0], S.grid[1]));
}

/**
 * Расстояния полосы фото до карт ids с поиском выравнивания: грубая сетка, затем уточнение вокруг трёх лучших
 * сдвигов (по любой из карт). Map id → расстояние (десятые доли; ~3 — та же полоса, ~18 — чужая).
 */
export function stripDistances(S, img, quad, ids, cache = new Map()) {
  const one = (q, k) => { let d = 0; for (let i = 0, o = k * S.n; i < S.n; i++, o++) { const t = q[i] - S.codes[o]; d += t * t; } return d; };
  const ks = ids.map(id => S.pos.get(id)).filter(k => k !== undefined), best = new Map(ks.map(k => [k, Infinity]));
  const run = offs => stripHashes(S, img, quad, cache, offs).map((q, n) => {
    let m = Infinity;
    for (const k of ks) { const d = one(q, k); if (d < best.get(k)) best.set(k, d); if (d < m) m = d; }
    return { o: offs[n], m };
  });
  const lead = run(COARSE).sort((a, b) => a.m - b.m).slice(0, 3);
  for (const { o } of lead) run(FINE.map(([dx, dy, sc]) => [o[0] + dx, o[1] + dy, o[2] + sc]));
  return new Map(ids.map(id => [id, S.pos.has(id) ? Math.round(best.get(S.pos.get(id)) / S.n * 100) / 10 : Infinity]));
}

/** Расстояние полосы до карты индекса: минимум по сдвигам среднего квадрата разности кодов; Infinity — карты нет. */
export function stripDistance(S, qs, id) {
  const k = S.pos.get(id);
  if (k === undefined) return Infinity;
  let m = Infinity;
  for (const q of qs) {
    let d = 0;
    for (let i = 0, o = k * S.n; i < S.n; i++, o++) { const t = q[i] - S.codes[o]; d += t * t; }
    if (d < m) m = d;
  }
  return Math.round(m / S.n * 100) / 10; // в десятых долях: ~0 — та же полоса, ~18 — чужая
}

/**
 * Переупорядочить ничью по картинке полосой номера. visual — { top, dist, has } из phash.nearest;
 * getDistances(ids) — расстояния полосы фото до этих карт (вычисляются только при ничьей); sameArt(a, b) — та же иллюстрация в каталоге (переставляются только такие). Лидер меняется, только если полоса другой карты ближе
 * хотя бы на margin (десятые доли расстояния полосы). Расстояния картинки остаются теми же по позициям (пороги VIS не меняются):
 * ничья остаётся ничьей и строка, как и раньше, просит проверить, но первой стоит карта с подходящим номером.
 */
export function refineByNumber(S, visual, getDistances, margin = S.margin ?? 0.5, sameArt = () => true) {
  const top = visual.top;
  if (!top.length) return visual;
  const best = top[0].d, tied = top.filter(t => t.d <= best + NEAR && S.pos.has(t.id) && (t === top[0] || sameArt(top[0].id, t.id)));
  if (tied.length < 2) return visual;
  const sd = getDistances(tied.map(t => t.id));
  const order = tied.slice().sort((a, b) => sd.get(a.id) - sd.get(b.id) || a.d - b.d);
  if (order[0].id === tied[0].id || sd.get(order[0].id) + margin > sd.get(tied[0].id)) return visual;
  const slots = top.map((t, i) => (sd.has(t.id) ? i : -1)).filter(i => i >= 0), out = top.slice(), over = new Map();
  slots.forEach((i, j) => { out[i] = { id: order[j].id, d: top[i].d }; over.set(order[j].id, top[i].d); });
  return { ...visual, top: out, over, dist: id => (over.has(id) ? over.get(id) : visual.dist(id)),
    number: { from: tied[0].id, to: order[0].id, strip: Object.fromEntries(sd) } };
}
