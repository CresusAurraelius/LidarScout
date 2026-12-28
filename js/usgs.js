// ---------- USGS elevation: grids, resolution check, download ----------
// Shared by index.html and ridgeline.html. Plain script: everything here is global. Needs proj4.
const sleep = ms => new Promise(res => setTimeout(res, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ELEV = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';
const NAIP = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage';
const IDX = 'https://index.nationalmap.gov/arcgis/rest/services/3DEPElevationIndex/MapServer';
function utmFor(lat, lon){                     // NAD83 UTM, the grid the 1 m lidar models are cut on
  const z = Math.min(23, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  const def = `+proj=utm +zone=${z} +ellps=GRS80 +towgs84=0,0,0 +units=m +no_defs`;
  return {epsg: 26900 + z, fwd: (lo, la) => proj4('EPSG:4326', def, [lo, la]), inv: (x, y) => proj4(def, 'EPSG:4326', [x, y])};
}
const SMOOTH_PTS = 1.5e6, MAX_PTS = 6e6, MAX_SIDE = 8000;   // points: smooth on phones / browser limit; USGS max pixels a side
function autoCell(w, h){                       // full 1 m lidar up to 1.2 km across, then coarser to stay near 1.4 M points
  const l = Math.max(w, h); return l <= 1200 ? 1 : Math.ceil(l / 1200 * 10) / 10;
}
function boxAt(lat, lon, w, h, cell){          // whole-metre corner so 1 m cells land exactly on the lidar grid
  const u = utmFor(lat, lon), [x, y] = u.fwd(lon, lat);
  const d = cell || autoCell(w, h), nx = Math.max(2, Math.round(w / d)), ny = Math.max(2, Math.round(h / d));
  const W = nx * d, H = ny * d, L = Math.round(x - W / 2), B = Math.round(y - H / 2);
  const ll = (X, Y) => { const [lo, la] = u.inv(X, Y); return [la, lo]; };
  return {u, L, B, W, H, nx, ny, d, auto: !cell, lat, lon, corners: [ll(L, B), ll(L + W, B), ll(L, B + H), ll(L + W, B + H)]};
}
const boxOK = sq => sq.nx * sq.ny <= MAX_PTS && sq.nx <= MAX_SIDE && sq.ny <= MAX_SIDE;
const qs = o => new URLSearchParams(o).toString();
async function getJSON(url){                   // USGS gateways time out now and then; try a few times
  let err;
  for(let t = 0; t < 3; t++){
    try { const r = await fetch(url); if(r.ok) return await r.json(); err = new Error('USGS answered ' + r.status); }
    catch(e){ err = e; }
    await new Promise(res => setTimeout(res, 1000 * (t + 1)));
  }
  throw err;
}
async function idxQuery(sq, layer, rel, fields){
  const env = {xmin: sq.L, ymin: sq.B, xmax: sq.L + sq.W, ymax: sq.B + sq.H, spatialReference: {wkid: sq.u.epsg}};
  const p = {geometry: JSON.stringify(env), geometryType: 'esriGeometryEnvelope', spatialRel: rel, returnGeometry: false, f: 'json'};
  if(fields) p.outFields = fields; else p.returnCountOnly = true;
  const r = await getJSON(`${IDX}/${layer}/query?${qs(p)}`);
  if(r.error) throw new Error(r.error.message);
  return fields ? r.features.map(f => f.attributes) : r.count;
}
function inRings(x, y, rings){                  // even-odd point in polygon
  let inside = false;
  for(const r of rings) for(let i = 0, j = r.length - 1; i < r.length; j = i++){
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
async function checkRes(sq){                   // what the elevation service will actually mosaic under this square
  const env = {xmin: sq.L, ymin: sq.B, xmax: sq.L + sq.W, ymax: sq.B + sq.H, spatialReference: {wkid: sq.u.epsg}};
  const r = await getJSON(`${ELEV.replace('exportImage', 'query')}?${qs({geometry: JSON.stringify(env), geometryType: 'esriGeometryEnvelope',
    spatialRel: 'esriSpatialRelIntersects', where: 'Category=1 AND LowPS<6', outFields: 'Name,LowPS,StartDate,EndDate',
    returnGeometry: true, outSR: sq.u.epsg, geometryPrecision: 0, f: 'json'})}`);
  if(r.error) throw new Error(r.error.message);
  const cover = ps => {                        // share of the square covered by rasters this fine
    const fs = r.features.filter(f => f.attributes.LowPS <= ps); let hit = 0;
    for(let i = 0; i < 20; i++) for(let j = 0; j < 20; j++){
      const x = sq.L + (i + .5) / 20 * sq.W, y = sq.B + (j + .5) / 20 * sq.H;
      if(fs.some(f => inRings(x, y, f.geometry.rings))) hit++; }
    return {frac: hit / 400, fs};
  };
  const yr = fs => { const y = fs.flatMap(f => [String(f.attributes.StartDate).slice(0, 4), String(f.attributes.EndDate).slice(0, 4)]).filter(v => /^\d{4}$/.test(v)).sort();
    return y.length ? (y[0] === y.at(-1) ? y[0] : `${y[0]}–${y.at(-1)}`) : ''; };
  const one = cover(1.5), mid = cover(5.5);
  const names = [...new Set(one.fs.map(f => f.attributes.Name))].slice(0, 2).join(', ');
  if(one.frac > .99) return {m: 1, label: '1 m lidar', good: true, note: `${names}${yr(one.fs) ? ' · flown ' + yr(one.fs) : ''}`};
  if(one.frac > 0) return {m: 1, label: `1 m lidar on ${Math.round(one.frac * 100)}% of it`, note: 'The rest of the area is coarser, so drops there look smoothed.'};
  if(mid.frac > .99){ const ps = Math.max(...mid.fs.map(f => f.attributes.LowPS));
    return {m: ps, label: `≈${Math.round(ps)} m elevation`, note: 'Good overall shapes; short drops will be softened.'}; }
  let lpc = [];
  try { lpc = await idxQuery(sq, 24, 'esriSpatialRelIntersects', 'project'); } catch(e){}
  return {m: 10, label: '10 m elevation only', note: 'Cliffs and drops will look smoothed, much like Google Earth.' +
    (lpc.length ? ` Lidar was flown here (${lpc[0].project}) but USGS hasn't published a 1 m model from it yet.` : '')};
}
async function fetchElev(sq, stop, onPart){     // big areas come in pieces (up to 4 at once), each retried on its own; stop() true = give up quietly
  const n = sq.nx * sq.ny, z = new Float32Array(n), ok = new Uint8Array(n);
  const kx = Math.max(Math.ceil(sq.W / 15000), Math.ceil(sq.nx / 3000)), ky = Math.max(Math.ceil(sq.H / 15000), Math.ceil(sq.ny / 3000));
  const jobs = [];
  for(let a = 0; a < ky; a++) for(let b = 0; b < kx; b++)
    jobs.push([Math.round(b * sq.nx / kx), Math.round((b + 1) * sq.nx / kx), Math.round(a * sq.ny / ky), Math.round((a + 1) * sq.ny / ky)]);
  let done = 0, next = 0;
  const one = async ([c0, c1, r0, r1]) => {    // columns c0..c1, rows r0..r1 counted from the north edge
    const w = c1 - c0, h = r1 - r0, m = w * h;
    const url = `${ELEV}?${qs({bbox: [sq.L + c0 * sq.d, sq.B + sq.H - r1 * sq.d, sq.L + c1 * sq.d, sq.B + sq.H - r0 * sq.d].join(','),
      bboxSR: sq.u.epsg, imageSR: sq.u.epsg, size: `${w},${h}`, format: 'bsq', pixelType: 'F32', interpolation: 'RSP_BilinearInterpolation', f: 'image'})}`;
    let err;
    for(let t = 0; t < 5; t++){
      try {
        const r = await fetch(url), buf = await r.arrayBuffer();
        if(r.ok && buf.byteLength >= m * 4){
          const f = new Float32Array(buf.slice(0, m * 4)), mask = new Uint8Array(buf, m * 4), bits = mask.length >= m / 8;
          for(let y = 0; y < h; y++) for(let x = 0; x < w; x++){
            const i = y * w + x, j = (r0 + y) * sq.nx + c0 + x, v = f[i];
            z[j] = v; ok[j] = (!bits || (mask[i >> 3] >> (7 - (i & 7))) & 1) && v > -1000 && v < 9000 ? 1 : 0;
          }
          if(onPart) onPart(++done, jobs.length);
          return;
        }
        err = new Error(`USGS elevation service answered ${r.status}`);
      } catch(e){ err = e; }
      if(stop()) return;
      await sleep([2, 4, 8, 15][t] * 1000 || 0);
    }
    throw new Error(`USGS didn't send ${jobs.length > 1 ? 'part of ' : ''}the elevation after 5 tries (${err.message}). Its servers have bad minutes, more often for big areas; try again shortly, or pick a smaller area.`);
  };
  const worker = async () => { while(next < jobs.length && !stop()) await one(jobs[next++]); };
  await Promise.all(Array.from({length: Math.min(4, jobs.length)}, worker));
  return stop() ? null : {z, ok};
}
function fillGaps(z, ok, W, H){                // nearest real elevation into gaps (breadth-first)
  let q = [], bad = 0;
  for(let i = 0; i < z.length; i++) if(ok[i]) q.push(i); else bad++;
  if(!bad) return 0;
  for(let k = 0; k < q.length; k++){
    const i = q[k], r = i / W | 0, c = i % W;
    for(const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, r > 0 ? i - W : -1, r < H - 1 ? i + W : -1])
      if(j >= 0 && !ok[j]){ ok[j] = 1; z[j] = z[i]; q.push(j); }
  }
  return bad;
}
async function notBlank(blob){               // outside NAIP coverage the service sends a flat black picture
  if(!blob) return null;
  const bm = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'); g.drawImage(bm, 0, 0, 32, 32);
  const px = g.getImageData(0, 0, 32, 32).data; let lo = 765, hi = 0;
  for(let i = 0; i < px.length; i += 4){ const v = px[i] + px[i+1] + px[i+2]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return hi - lo < 12 ? null : blob;
}
