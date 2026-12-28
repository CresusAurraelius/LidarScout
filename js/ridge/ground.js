// ---------- ground: elevation layers and the eye-level mesh ----------
// Used by the page and by mesh-worker.js. Plain functions, no page access.
// Two kinds of layer. A plain one is a north-up grid: {L, B, d, nx, ny, z} = west edge, south edge, cell size (m), columns, rows, Float32 heights (NaN = none).
// A clip is a square window that slides along with you without copying: cell (i, j), counted from the UTM origin with j going
// north, lives at row j & mask, column i & mask. {d, off, n, mask, ox, oy, nx, ny, L, B, z}: off shifts the cell edges, (ox, oy) is the
// window's first cell, nx = ny its width in cells, L and B its west and south edges.
const CURVE = .87 / (2 * 6371000);              // earth curvature less normal refraction: drop = CURVE * distance^2
const EDGE = .06;                               // share of a layer's width over which it blends into the next coarser one
const INNER_R = 120;                            // metres: the part of the mesh drawn whichever way you look

function makeClip(id, d, off, n){ return {id, d, off, n, mask: n - 1, ox: 0, oy: 0, nx: 0, ny: 0, L: 0, B: 0, z: new Float32Array(n * n).fill(NaN)}; }
function clipFill(l, i0, j0, w, h){              // forget a block of cells
  for(let j = j0; j < j0 + h; j++){ const r = (j & l.mask) * l.n, a = i0 & l.mask, k = Math.min(w, l.n - a); l.z.fill(NaN, r + a, r + a + k); if(w > k) l.z.fill(NaN, r, r + w - k); }
}
function clipMove(l, ox, oy, w){                 // slide the window; returns the blocks that came into it, now empty
  const X0 = Math.max(ox, l.ox), X1 = Math.min(ox + w, l.ox + l.nx), Y0 = Math.max(oy, l.oy), Y1 = Math.min(oy + w, l.oy + l.ny);
  const out = X0 >= X1 || Y0 >= Y1 ? [[ox, oy, w, w]] : [[ox, oy, w, Y0 - oy], [ox, Y1, w, oy + w - Y1], [ox, Y0, X0 - ox, Y1 - Y0], [X1, Y0, ox + w - X1, Y1 - Y0]].filter(r => r[2] > 0 && r[3] > 0);
  out.forEach(r => clipFill(l, ...r));
  Object.assign(l, {ox, oy, nx: w, ny: w, L: ox * l.d + l.off, B: oy * l.d + l.off}); return out;
}
function clipWrite(l, i0, top, w, h, data, gaps){ // a north-up block whose first row is cell row top; gaps = only fill what is empty
  const a = Math.max(i0, l.ox), b = Math.min(i0 + w, l.ox + l.nx), c = Math.max(top - h + 1, l.oy), d = Math.min(top + 1, l.oy + l.ny);
  if(a >= b || c >= d) return null;
  for(let j = c; j < d; j++){ const r = (j & l.mask) * l.n, s = (top - j) * w - i0; for(let i = a; i < b; i++){ const k = r + (i & l.mask); if(!gaps || l.z[k] !== l.z[k]) l.z[k] = data[s + i]; } }
  return [a, c, b - a, d - c];
}
function clipAt(l, x, y){
  const u = (x - l.off) / l.d - .5, v = (y - l.off) / l.d - .5, i = Math.floor(u), j = Math.floor(v), m = l.mask, z = l.z;
  if(i < l.ox || j < l.oy || i >= l.ox + l.nx - 1 || j >= l.oy + l.ny - 1) return NaN;
  const a = u - i, b = v - j, p = (j & m) * l.n, q = (j + 1 & m) * l.n, e = i & m, f = i + 1 & m;
  return (z[p + e] * (1 - a) + z[p + f] * a) * (1 - b) + (z[q + e] * (1 - a) + z[q + f] * a) * b;
}
function layerAt(l, x, y){                      // bilinear; NaN outside or in a gap
  if(l.mask) return clipAt(l, x, y);
  const u = (x - l.L) / l.d - .5, v = (l.B + l.ny * l.d - y) / l.d - .5;
  if(!(u >= 0 && v >= 0 && u < l.nx - 1 && v < l.ny - 1)) return NaN;
  const i = u | 0, j = v | 0, k = j * l.nx + i, a = u - i, b = v - j, z = l.z;
  return (z[k] * (1 - a) + z[k + 1] * a) * (1 - b) + (z[k + l.nx] * (1 - a) + z[k + l.nx + 1] * a) * b;
}
const cub = (p, q, r, s, t) => q + .5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
function layerSmooth(l, x, y){                  // Catmull-Rom: rounds off the 1 m facets at your feet
  if(l.mask){
    const u = (x - l.off) / l.d - .5, v = (y - l.off) / l.d - .5, i = Math.floor(u), j = Math.floor(v), m = l.mask, z = l.z;
    if(i < l.ox + 1 || j < l.oy + 1 || i > l.ox + l.nx - 3 || j > l.oy + l.ny - 3) return clipAt(l, x, y);
    const row = r => { const p = (r & m) * l.n; return cub(z[p + (i - 1 & m)], z[p + (i & m)], z[p + (i + 1 & m)], z[p + (i + 2 & m)], u - i); };
    const h = cub(row(j - 1), row(j), row(j + 1), row(j + 2), v - j); return h === h ? h : clipAt(l, x, y);
  }
  const u = (x - l.L) / l.d - .5, v = (l.B + l.ny * l.d - y) / l.d - .5, i = Math.floor(u), j = Math.floor(v);
  if(i < 1 || j < 1 || i > l.nx - 3 || j > l.ny - 3) return layerAt(l, x, y);
  const a = u - i, b = v - j, z = l.z, row = k => cub(z[k - 1], z[k], z[k + 1], z[k + 2], a), k = j * l.nx + i;
  const h = cub(row(k - l.nx), row(k), row(k + l.nx), row(k + 2 * l.nx), b);
  return h === h ? h : layerAt(l, x, y);
}
function groundAt(Ls, x, y, smooth, i = 0){     // Ls sorted fine to coarse
  for(; i < Ls.length; i++){
    const l = Ls[i], W = l.nx * l.d, H = l.ny * l.d;
    let v = smooth && i === 0 ? layerSmooth(l, x, y) : layerAt(l, x, y);
    if(v !== v) continue;
    const e = Math.min(x - l.L, l.L + W - x, y - l.B, l.B + H - y) / (W * EDGE);
    if(e < 1 && i + 1 < Ls.length){ const w = groundAt(Ls, x, y, false, i + 1); if(w === w) v = w + (v - w) * Math.max(0, e); }
    return v;
  }
  return NaN;
}
const reachOf = (l, x, y) => Math.min(x - l.L, l.L + l.nx * l.d - x, y - l.B, l.B + l.ny * l.d - y);
function cellAt(Ls, x, y){ const l = Ls.find(l => layerAt(l, x, y) === layerAt(l, x, y)); return l ? l.d : NaN; }

function meshRadii(grow, rMax){                 // half-metre rings near you, then rings that widen with distance
  const r = [0];
  while(r[r.length - 1] < rMax) r.push(r[r.length - 1] + Math.max(.5, r[r.length - 1] * grow));
  return r;
}
// Terrain as rings of points around the eye, so detail matches what the eye can see at every distance.
// Positions are metres east, north and up from (x, y, 0), with the earth's curve taken off the height.
function buildMesh({x, y, eyeH, nAz, grow, rMax}, Ls){
  const R = meshRadii(grow, rMax), rows = R.length, pos = new Float32Array(rows * nAz * 3), nor = new Int8Array(rows * nAz * 4);
  const reach = Ls.map(l => reachOf(l, x, y)), g0 = groundAt(Ls, x, y, true);
  if(g0 !== g0) return null;
  const ez = g0 + eyeH, best = new Float32Array(nAz), crest = [];
  const cell = r => { for(let i = 0; i < Ls.length; i++) if(r < reach[i]) return Ls[i].d; return Ls[Ls.length - 1].d; };
  for(let i = 0; i < nAz; i++){
    const az = i / nAz * 2 * Math.PI, s = Math.sin(az), c = Math.cos(az);
    let top = -Infinity, seen = 0, gone = false; const col = [];
    for(let j = 0; j < rows; j++){
      const k = (j * nAz + i) * 3, r1 = R[j];
      let r = r1, z = NaN;
      if(gone){ pos[k] = pos[k - nAz * 3]; pos[k + 1] = pos[k + 1 - nAz * 3]; pos[k + 2] = pos[k + 2 - nAz * 3]; continue; }
      const dr = j ? r1 - R[j - 1] : 0, n = r1 > 100 ? Math.min(6, Math.ceil(dr / cell(r1))) : 1;
      let hi = -Infinity;                       // of the ground this ring stands for, keep the point that sticks up most: ridges stay sharp
      for(let m = 0; m < n; m++){
        const q = r1 - dr * m / n, h = groundAt(Ls, x + q * s, y + q * c, q < 250);
        if(h !== h) continue;
        const a = q ? (h - CURVE * q * q - ez) / q : 0;
        if(a > hi || z !== z){ hi = a; z = h; r = q; }
      }
      if(z !== z){ if(!j) return null; gone = true; j--; continue; }
      pos[k] = r * s; pos[k + 1] = r * c; pos[k + 2] = z - CURVE * r * r;
      if(r1 < 25) continue;
      if(hi >= top){ if(seen && r > R[seen] * 1.15 + 30) col.push(seen); top = hi; seen = j; }
    }
    if(seen) col.push(seen);
    crest.push(col);
  }
  for(let j = 0; j < rows; j++) for(let i = 0; i < nAz; i++){
    const a = (j * nAz + (i + 1) % nAz) * 3, b = (j * nAz + (i + nAz - 1) % nAz) * 3, c = (Math.min(rows - 1, j + 1) * nAz + i) * 3, d = (Math.max(0, j - 1) * nAz + i) * 3, k = (j * nAz + i) * 4;
    const ax = pos[a] - pos[b], ay = pos[a + 1] - pos[b + 1], az = pos[a + 2] - pos[b + 2], bx = pos[c] - pos[d], by = pos[c + 1] - pos[d + 1], bz = pos[c + 2] - pos[d + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const q = Math.hypot(nx, ny, nz) * (nz < 0 ? -1 : 1);
    if(!q){ nor[k + 2] = 127; continue; }
    nor[k] = nx / q * 127; nor[k + 1] = ny / q * 127; nor[k + 2] = nz / q * 127;
  }
  return {pos, nor, rows, nAz, x, y, ez, inner: R.findIndex(r => r >= INNER_R), crest: linkCrests(crest, pos, nAz)};
}
function linkCrests(cols, pos, nAz){            // where ground drops out of sight, joined across neighbouring bearings: ridge outlines
  const out = [];
  const info = (j, i) => { const k = (j * nAz + i) * 3; return [k, Math.log(Math.hypot(pos[k], pos[k + 1]) + 1)]; };
  for(let i = 0; i < nAz; i++){
    const n = (i + 1) % nAz;
    for(const j of cols[i]){
      const [k, r] = info(j, i); let bestK = -1, gap = .1;
      for(const m of cols[n]){ const [q, s] = info(m, n), g = Math.abs(s - r); if(g < gap){ gap = g; bestK = q; } }
      if(bestK >= 0) out.push(pos[k], pos[k + 1], pos[k + 2], pos[bestK], pos[bestK + 1], pos[bestK + 2]);
    }
  }
  return new Float32Array(out);
}
// The line of sight from the eye to a point: height samples, and the ground that rises most above the line.
function sightline(Ls, x, y, ez, tx, ty, tz){
  const D = Math.hypot(tx - x, ty - y), slope = (tz - CURVE * D * D - ez) / D, pts = []; let block = null, worst = .15;
  const step = r => Math.max(.7, Math.min(r * .004, cellAt(Ls, x + (tx - x) * r / D, y + (ty - y) * r / D) || 10));
  for(let r = .5; r < D - 1; r += step(r)){
    const g = groundAt(Ls, x + (tx - x) * r / D, y + (ty - y) * r / D); if(g !== g) continue;
    const h = g - CURVE * r * r, over = h - (ez + slope * r);
    pts.push([r, h]);
    if(over > worst && r < D * .995){ worst = over; block = {r, z: g, over}; }
  }
  return {D, slope, pts, block};
}
function castRay(Ls, x, y, ez, dx, dy, dz, rMax){   // first ground along a view ray (unit direction); null = sky
  const f = Math.hypot(dx, dy) || 1e-6, m = dz / f; let p = 0;
  const under = r => { const g = groundAt(Ls, x + dx / f * r, y + dy / f * r); return g !== g ? null : g - CURVE * r * r - (ez + m * r); };
  for(let r = .1; r < rMax; r += Math.max(.25, r * .004)){
    const u = under(r); if(u === null) return null;
    if(u > 0){ let a = p, b = r; for(let k = 0; k < 18; k++){ const c = (a + b) / 2; under(c) > 0 ? b = c : a = c; }
      const X = x + dx / f * b, Y = y + dy / f * b; return {x: X, y: Y, r: b, z: groundAt(Ls, X, Y), cell: cellAt(Ls, X, Y)}; }
    p = r;
  }
  return null;
}
