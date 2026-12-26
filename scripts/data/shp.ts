/** Reads polygons from a shapefile one record at a time: the OpenStreetMap land file is far too big to load whole. */
import fs from 'node:fs';
import type { Ring } from './geo';

/** Yields the rings of every polygon record. Outer rings run clockwise, holes the other way. */
export function* readPolygons(file: string): Generator<Ring[]> {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, head = Buffer.alloc(8);
    for (let at = 100; at < size; ) {
      fs.readSync(fd, head, 0, 8, at);
      const bytes = head.readInt32BE(4) * 2, b = Buffer.alloc(bytes);
      for (let got = 0; got < bytes; ) got += fs.readSync(fd, b, got, Math.min(bytes - got, 1 << 30), at + 8 + got);
      at += 8 + bytes;
      if (b.readInt32LE(0) !== 5) continue;
      const parts = b.readInt32LE(36), points = b.readInt32LE(40), xy = 44 + parts * 4;
      const rings: Ring[] = [];
      for (let p = 0; p < parts; p++) {
        const from = b.readInt32LE(44 + p * 4), to = p + 1 < parts ? b.readInt32LE(48 + p * 4) : points;
        const ring: Ring = new Array(to - from);
        for (let i = from; i < to; i++) ring[i - from] = [b.readDoubleLE(xy + i * 16), b.readDoubleLE(xy + i * 16 + 8)];
        rings.push(ring);
      }
      yield rings;
    }
  } finally { fs.closeSync(fd); }
}

const M = 111_195;
/** Douglas-Peucker with a tolerance in metres, smaller inside the given spots. Returns null when nothing with an area is left. */
export function thin(ring: Ring, metres: number, spots: { box: number[]; error: number }[] = []): Ring | null {
  const n = ring.length - 1;
  if (n < 3) return null;
  let mid = 0, s = 90, t = -90;
  for (const p of ring) { if (p[1] < s) s = p[1]; if (p[1] > t) t = p[1]; }
  // Long rings span many latitudes, so the scale is taken per segment.
  const flat = t - s < 1 ? Math.cos(((s + t) / 2) * Math.PI / 180) : 0;
  let far = -1;
  for (let i = 1; i < n; i++) { const d = (ring[i]![0] - ring[0]![0]) ** 2 + (ring[i]![1] - ring[0]![1]) ** 2; if (d > far) { far = d; mid = i; } }
  const keep = new Uint8Array(n + 1);
  keep[0] = keep[mid] = keep[n] = 1;
  const weight = spots.length ? ring.map((p) => { let w = 1; for (const { box: b, error } of spots) if (p[0] > b[0]! - 0.05 && p[0] < b[2]! + 0.05 && p[1] > b[1]! - 0.05 && p[1] < b[3]! + 0.05) w = Math.max(w, (metres / error) ** 2); return w; }) : null;
  const stack = [0, mid, mid, n], lim = (metres / M) ** 2;
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    if (b - a < 2) continue;
    const [ax, ay] = ring[a]!, k = flat || Math.cos(ay * Math.PI / 180), dx = (ring[b]![0] - ax) * k, dy = ring[b]![1] - ay, l = dx * dx + dy * dy;
    let worst = lim, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (ring[i]![0] - ax) * k, py = ring[i]![1] - ay, u = l ? Math.max(0, Math.min(1, (px * dx + py * dy) / l)) : 0;
      const d = ((px - u * dx) ** 2 + (py - u * dy) ** 2) * (weight ? weight[i]! : 1);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push(a, at, at, b); }
  }
  const out = ring.filter((_, i) => keep[i]);
  return out.length > 3 ? out : null;
}
