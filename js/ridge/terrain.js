// ---------- terrain: which elevation to fetch, and spots kept for no signal ----------
const PHONE = matchMedia('(pointer: coarse)').matches;
const SPECS = PHONE                             // cell size and half width in metres, fine to coarse
  ? [{d: 1, half: 400}, {d: 4, half: 2000}, {d: 10, half: 7000, tiles: 14}, {d: 30, half: 21000, tiles: 12}]
  : [{d: 1, half: 600}, {d: 3, half: 2400}, {d: 10, half: 8000, tiles: 14}, {d: 30, half: 30000, tiles: 12}];
const MESH = PHONE ? {nAz: 1536, grow: .011} : {nAz: 2560, grow: .0085};
const MOVE_ON = .45;                            // fetch a new layer once you are this share of its half width from its middle
const KEEP_SPOTS = 6;                           // newest spots kept in the browser
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

const centreOff = (l, x, y) => Math.max(Math.abs(x - l.L - l.nx * l.d / 2), Math.abs(y - l.B - l.ny * l.d / 2));
function specBox(u, x, y, {d, half}){
  const L = Math.round((x - half) / d) * d, B = Math.round((y - half) / d) * d, n = 2 * half / d;
  return {u, L, B, W: 2 * half, H: 2 * half, nx: n, ny: n, d};
}
async function usgsLayer(sq, stop){
  const got = await fetchElev(sq, stop);
  if(!got) return null;
  for(let i = 0; i < got.z.length; i++) if(!got.ok[i]) got.z[i] = NaN;
  if(!got.ok.some(v => v)) throw new Error('USGS has no elevation here');
  return {L: sq.L, B: sq.B, d: sq.d, nx: sq.nx, ny: sq.ny, z: got.z};
}
// Mapzen terrain tiles: the same USGS 10 m data in ready-made pieces, so they arrive in a second or two (zoom 14 is about 8 m, 12 about 30 m).
// They hold some corrupt points, single pixels tens of metres too high (or low) that would stand up as spires. A point that
// sticks out past everything in a circle around it, by more than that ground varies, is one; the circle is filled in from its edge.
const SPIKE = 4;                                // metres
function despike(z, W, H, R){
  const ring = []; for(let a = 0; a < 24; a++) ring.push([Math.round(R * Math.sin(a * Math.PI / 12)), Math.round(R * Math.cos(a * Math.PI / 12))]);
  const off = ring.map(([a, b]) => b * W + a); let n = 0;
  for(let j = R; j < H - R; j++) for(let i = R; i < W - R; i++){
    const k = j * W + i, v = z[k], up = v >= z[k - 1] && v >= z[k + 1] && v >= z[k - W] && v >= z[k + W], dn = v <= z[k - 1] && v <= z[k + 1] && v <= z[k - W] && v <= z[k + W];
    if(!up && !dn || Math.abs(v - (z[k - R] + z[k + R] + z[k - R * W] + z[k + R * W]) / 4) < SPIKE) continue;
    const q = off.map(o => z[k + o]).filter(h => h === h).sort((a, b) => a - b); if(q.length < 24) continue;
    const slack = SPIKE + q[19] - q[4];
    if(!(up && v > q[23] + slack || dn && v < q[0] - slack)) continue;
    n++;
    for(let b = 1 - R; b < R; b++) for(let a = 1 - R; a < R; a++) if(Math.hypot(a, b) < R - .5){
      let s = 0, w = 0; ring.forEach(([c, d], m) => { const g = 1 / ((a - c) ** 2 + (b - d) ** 2 + .01); s += g * z[k + off[m]]; w += g; }); z[k + b * W + a] = s / w;
    }
  }
  return n;
}
async function tileLayer(sq, zoom, stop){
  const G = 24, N = 256 * 2 ** zoom, px = new Float64Array((G + 1) ** 2), py = new Float64Array((G + 1) ** 2);
  for(let j = 0; j <= G; j++) for(let i = 0; i <= G; i++){
    const [lo, la] = sq.u.inv(sq.L + sq.W * i / G, sq.B + sq.H * (1 - j / G)), k = j * (G + 1) + i;
    px[k] = (lo + 180) / 360 * N; py[k] = (1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * N;
  }
  const x0 = Math.floor((Math.min(...px) - 2) / 256), x1 = Math.floor((Math.max(...px) + 2) / 256), y0 = Math.floor((Math.min(...py) - 2) / 256), y1 = Math.floor((Math.max(...py) + 2) / 256);
  const W = (x1 - x0 + 1) * 256, src = new Float32Array(W * (y1 - y0 + 1) * 256).fill(NaN), list = [];
  for(let b = y0; b <= y1; b++) for(let a = x0; a <= x1; a++) list.push([a, b]);
  let ok = 0;
  await pool(list, 16, async ([a, b]) => {
    if(stop()) return;
    try {
      const bm = await createImageBitmap(await retry(async () => (await getOK(`${TERRARIUM}/${zoom}/${a}/${b}.png`)).blob(), 3), {colorSpaceConversion: 'none', premultiplyAlpha: 'none'});
      const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bm, 0, 0);
      const t = g.getImageData(0, 0, 256, 256).data;
      for(let r = 0; r < 256; r++) for(let q = 0; q < 256; q++){ const i = (r * 256 + q) * 4; src[((b - y0) * 256 + r) * W + (a - x0) * 256 + q] = t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768; }
      ok++;
    } catch(e){}
  });
  if(stop()) return null;
  if(!ok) throw new Error('the terrain tiles did not answer');
  const rows = src.length / W, R = zoom > 13 ? 6 : 4; for(let k = 0; k < 3 && despike(src, W, rows, R); k++);
  const z = new Float32Array(sq.nx * sq.ny), G1 = G + 1;
  for(let r = 0; r < sq.ny; r++){
    const v = (r + .5) / sq.ny * G, j = Math.min(G - 1, v | 0), b = v - j;
    for(let c = 0; c < sq.nx; c++){
      const u = (c + .5) / sq.nx * G, i = Math.min(G - 1, u | 0), a = u - i, k = j * G1 + i;
      const at = m => (m[k] * (1 - a) + m[k + 1] * a) * (1 - b) + (m[k + G1] * (1 - a) + m[k + G1 + 1] * a) * b;
      const X = at(px) - x0 * 256 - .5, Y = at(py) - y0 * 256 - .5, p = X | 0, q = Y | 0, s = X - p, t = Y - q, o = q * W + p;
      z[r * sq.nx + c] = (src[o] * (1 - s) + src[o + 1] * s) * (1 - t) + (src[o + W] * (1 - s) + src[o + W + 1] * s) * t;
    }
  }
  return {L: sq.L, B: sq.B, d: sq.d, nx: sq.nx, ny: sq.ny, z};
}
async function fetchLayer(u, x, y, spec, stop){
  const sq = specBox(u, x, y, spec);
  if(!spec.tiles) return usgsLayer(sq, stop);    // lidar detail near you: only USGS has it, and it can take half a minute
  try { return await tileLayer(sq, spec.tiles, stop); } catch(e){ return usgsLayer(sq, stop); }
}

// Spots kept for no signal: {lat, lon, name, epsg, t, layers, photos, peaks}, listed in localStorage under "ridgeSpots".
const spotList = () => { try { return JSON.parse(store('ridgeSpots') || '[]'); } catch(e){ return []; } };
async function keepSpot(p){
  const k = `g:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  if(!await cachePut(k, p)) return false;
  const mb = Math.round((p.layers.reduce((s, l) => s + l.z.byteLength, 0) + p.photos.reduce((s, f) => s + f.blob.size, 0)) / 1e6);
  const L = spotList().filter(s => s.k !== k); L.unshift({k, lat: p.lat, lon: p.lon, name: p.name, t: p.t, mb});
  while(L.length > KEEP_SPOTS) dropSpot(L.pop().k);
  store('ridgeSpots', JSON.stringify(L)); return true;
}
function dropSpot(k){ idbDo('readwrite', s => s.delete(k)); store('ridgeSpots', JSON.stringify(spotList().filter(s => s.k !== k))); }
async function findSpot(lat, lon){              // a kept spot whose finest grid reaches here
  const off = s => Math.hypot((s.lat - lat) * 111000, (s.lon - lon) * 111000 * Math.cos(lat * Math.PI / 180));
  const s = spotList().filter(s => off(s) < SPECS[0].half * .7).sort((a, b) => off(a) - off(b))[0];
  return s ? cacheGet(s.k) : null;
}

// Named summits from the USGS names database
async function fetchPeaks(lat, lon){
  const dy = .19, dx = dy / Math.cos(lat * Math.PI / 180);
  const j = await jget(`https://carto.nationalmap.gov/arcgis/rest/services/geonames/MapServer/5/query?${qs({geometry: JSON.stringify({xmin: lon - dx, ymin: lat - dy, xmax: lon + dx, ymax: lat + dy, spatialReference: {wkid: 4326}}),
    geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, where: "gaz_featureclass='Summit'", outFields: 'gaz_name', returnGeometry: true, f: 'json'})}`);
  return (j.features || []).filter(f => f.geometry?.points?.[0]).map(f => ({name: f.attributes.gaz_name, lon: f.geometry.points[0][0], lat: f.geometry.points[0][1]}));
}
