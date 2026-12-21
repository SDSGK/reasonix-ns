// Pure canvas colour/random helpers shared by the galaxy renderer.
export const rgb = (color: string): [number, number, number] => {
  const s = color.trim();
  // Accept rgb()/rgba() as well as hex, because mix() returns rgb(...) and its
  // output is fed straight back through rgba()/mix() in the galaxy painter.
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  const h = s.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const v = parseInt(n, 16);
  if (!Number.isFinite(v)) return [255, 255, 255];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

export const rgba = (color: string, a: number) => {
  const [r, g, b] = rgb(color);
  return `rgba(${r},${g},${b},${a})`;
};

export const mix = (a: string, b: string, t: number) => {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b);
  return `rgb(${Math.round(r1 + (r2 - r1) * t)},${Math.round(g1 + (g2 - g1) * t)},${Math.round(b1 + (b2 - b1) * t)})`;
};

export const mulberry32 = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const gauss = (rnd: () => number) => (rnd() + rnd() + rnd() + rnd() - 2) * 0.5;
