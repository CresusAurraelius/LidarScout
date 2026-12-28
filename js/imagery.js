// ---------- dated aerial photos: Esri Wayback, NAIP, Sentinel-2, Forest Service ----------
// Shared by index.html and ridgeline.html. Lists and downloads only; the panels live in the pages. Needs js/usgs.js.
const PC = 'https://planetarycomputer.microsoft.com/api';
const WB = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery';
const WB_CFG = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

async function retry(f, n = 4){
  let err;
  for(let t = 0; t < n; t++){ try { return await f(); } catch(e){ err = e; } if(t < n - 1) await sleep([1, 3, 6, 10][t] * 1000); }
  throw err;
}
async function getOK(url, opt){ const r = await fetch(url, opt); if(!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`); return r; }
const jget = (url, opt) => retry(async () => (await getOK(url, opt)).json());
async function pool(list, n, f){ let i = 0; await Promise.all(Array.from({length: Math.min(n, list.length)}, async () => { while(i < list.length){ const k = i++; await f(list[k], k); } })); }
const toJpeg = c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('the browser could not make the picture')), 'image/jpeg', .9));
const toClear = c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('the browser could not make the picture')), 'image/webp', .92));   // keeps see-through gaps; PNG where a browser can't write WebP
const day = d => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

// Planetary Computer: catalogue search, then each scene cut to this box (PNG keeps the edges of a scene see-through)
async function stac(body, pages){
  const out = []; let url = `${PC}/stac/v1/search`, b = body, method = 'POST';
  for(let p = 0; p < pages; p++){
    const j = await jget(url, method === 'POST' ? {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)} : undefined);
    out.push(...(j.features || []));
    const nx = (j.links || []).find(l => l.rel === 'next'); if(!nx) break;
    url = nx.href; method = nx.method || 'GET'; b = nx.merge ? {...b, ...nx.body} : nx.body;
  }
  return out;
}
const rings = g => !g ? [] : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
const PC_MAX = 2048;                             // the service shrinks anything bigger without saying so: ask in pieces
async function pcImage(F, coll, items, q, native, solid){
  const s = Math.max(native, Math.max(F.W, F.H) / F.cap), pw = Math.max(16, Math.round(F.W / s)), ph = Math.max(16, Math.round(F.H / s));
  const sx = F.W / pw, sy = F.H / ph, crs = 'epsg:' + F.u.epsg, T = F.B + F.H;
  const url = (id, c0, r0, c1, r1, fmt) => `${PC}/data/v1/item/bbox/${[F.L + c0 * sx, T - r1 * sy, F.L + c1 * sx, T - r0 * sy].map(v => v.toFixed(2)).join(',')}` +
    `/${c1 - c0}x${r1 - r0}.${fmt}?${qs({collection: coll, item: id, coord_crs: crs, dst_crs: crs, ...q})}`;
  const cs = [[0, 0], [F.W, 0], [0, F.H], [F.W, F.H]].map(([x, y]) => F.ll(x, y));
  const whole = solid && Math.max(pw, ph) <= PC_MAX && items.find(it => cs.every(([x, y]) => inRings(x, y, rings(it.geometry))));
  if(whole) return retry(async () => (await getOK(url(whole.id, 0, 0, pw, ph, 'jpg'))).blob());
  const parts = [], jobs = [];
  items.forEach((it, k) => {                    // each scene only over the part of the box it covers
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for(const r of rings(it.geometry)) for(const [lo, la] of r){ const [x, y] = F.u.fwd(lo, la);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const c0 = Math.max(0, Math.floor((x0 - F.L) / sx)), c1 = Math.min(pw, Math.ceil((x1 - F.L) / sx));
    const r0 = Math.max(0, Math.floor((T - y1) / sy)), r1 = Math.min(ph, Math.ceil((T - y0) / sy));
    for(let r = r0; r < r1; r += PC_MAX) for(let c = c0; c < c1; c += PC_MAX) jobs.push([k, it.id, c, r, Math.min(c1, c + PC_MAX), Math.min(r1, r + PC_MAX)]);
  });
  let lost = 0;
  await pool(jobs, 4, async ([k, id, c0, r0, c1, r1]) => {
    try { const b = await retry(async () => (await getOK(url(id, c0, r0, c1, r1, 'png'))).blob(), 3);
      parts.push([k, await createImageBitmap(b), c0, r0, c1 - c0, r1 - r0]); } catch(e){ lost++; console.warn('scene skipped', id, e); }
  });
  if(!parts.length || lost > jobs.length / 2) throw new Error('the Planetary Computer sent no picture');
  const c = document.createElement('canvas'); c.width = pw; c.height = ph;
  const g = c.getContext('2d'); if(!F.clear){ g.fillStyle = '#1d2026'; g.fillRect(0, 0, pw, ph); }
  parts.sort((a, b) => a[0] - b[0]).forEach(([, bm, x, y, w, h]) => { g.drawImage(bm, x, y, w, h); bm.close(); });
  return F.clear ? toClear(c) : toJpeg(c);
}
async function pcNaipList(F){
  const f = await stac({collections: ['naip'], bbox: F.bb, limit: 500,
    fields: {include: ['id', 'geometry', 'properties.datetime', 'properties.gsd', 'properties.naip:year', 'properties.naip:state'], exclude: ['assets', 'links']}}, 2);
  const by = {};
  for(const it of f){ const p = it.properties, y = String(p['naip:year'] || p.datetime.slice(0, 4)); (by[y] = by[y] || []).push(it); }
  return Object.entries(by).map(([y, its]) => {
    its.sort((a, b) => a.properties.datetime.localeCompare(b.properties.datetime));
    const ds = its.map(i => i.properties.datetime.slice(0, 10)), d0 = ds[0], d1 = ds.at(-1);
    const gsd = Math.min(...its.map(i => i.properties.gsd || 1)), st = [...new Set(its.map(i => (i.properties['naip:state'] || '').toUpperCase()))].filter(Boolean).join('/');
    return {src: 'naip', id: y, date: d0, gsd, months: [...new Set(ds.map(d => +d.slice(5, 7)))],
      label: `${y} · ${day(d0)}${d1 !== d0 ? ' – ' + day(d1) : ''}`,
      info: `USDA NAIP · ${gsd} m · ${st ? st + ' · ' : ''}flown ${d0}${d1 !== d0 ? ' to ' + d1 : ''}`,
      items: its.map(i => ({id: i.id, geometry: i.geometry}))};
  });
}
// USDA's imagery portal (imagery.geoplatform.gov): a NAIP service for each year back to 2004, NAPP 1996-2003,
// and the Forest Service's old aerial photos (film back to the 1930s) for the Southwest (NM, AZ) and Alaska.
// ArcGIS image services: exportImage cuts straight into this area's UTM grid, locked to one flight's rasters.
const GEO = 'https://imagery.geoplatform.gov/iipp/rest/services';
const NAIP_YEARS = Array.from({length: 20}, (_, i) => 2004 + i);         // 2004-2023 on the portal
const USFS = [                                   // service, kind of photo, bands to show, where it covers
  ['Aerial_Film/Pan_pre2000_USFS_R3_Southwest_multiRes_Public', 'black-and-white film', null, 'sw'],
  ['Aerial_Film/RGB_pre2000_USFS_R3_Southwest_multiRes_Public', 'colour film', '0,1,2', 'sw'],
  ['Aerial_Imagery/RGBI_post2000_USFS_R3_Southwest_multiRes_Public', 'colour', '0,1,2', 'sw'],
  ['Aerial_Film/Pan_pre2000_USFS_R10_Alaska_multiRes_Public', 'black-and-white film', null, 'ak'],
  ['Aerial_Imagery/Pan_post2000_USFS_R10_Alaska_multiRes_Public', 'black-and-white', null, 'ak'],
  ['Aerial_Imagery/RGB_post2000_USFS_R10_Alaska_multiRes_Public', 'colour', '0,1,2', 'ak'],
  ['Aerial_Imagery/RGBI_post2000_USFS_R10_Alaska_multiRes_Public', 'colour', '0,1,2', 'ak']];
async function agsQuery(F, svc, fields){          // this area's rasters in one service, with their outlines in lon/lat
  const env = {xmin: F.L, ymin: F.B, xmax: F.L + F.W, ymax: F.B + F.H, spatialReference: {wkid: F.u.epsg}};
  const j = await jget(`${GEO}/${svc}/ImageServer/query?${qs({geometry: JSON.stringify(env), geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects',
    where: 'category=1', outFields: fields, returnGeometry: true, outSR: 4326, geometryPrecision: 5, f: 'json'})}`);
  if(j.error) throw new Error(j.error.message || 'the imagery portal refused');
  return j.features || [];
}
function coverOf(F, feats){                       // share of the area inside these outlines (12 x 12 samples)
  let hit = 0;
  for(let i = 0; i < 12; i++) for(let j = 0; j < 12; j++){
    const [lo, la] = F.ll((i + .5) / 12 * F.W, (j + .5) / 12 * F.H);
    if(feats.some(f => f.geometry && inRings(lo, la, f.geometry.rings || []))) hit++; }
  return hit / 144;
}
const pct = c => c > .985 ? '' : ` · covers ${Math.max(1, Math.round(c * 100))}% of this area`;
async function geoNaipList(F){                     // NAIP years on the portal, plus NAPP (1996-2003)
  const out = [], napp = nappList(F);
  await pool(NAIP_YEARS, 10, async y => {
    let fs = [];
    try { fs = await agsQuery(F, `NAIP/NAIP${y}_CONUS`, 'objectid,name,state,resolution'); } catch(e){ return; }
    if(!fs.length) return;
    const ds = fs.map(f => ((f.attributes.name || '').match(/_((?:19|20)\d{6})(?:_\d{8})?(?:\.\w+)?$/) || [])[1]).filter(Boolean)
      .map(d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`).sort();
    const d0 = ds[0] || String(y), d1 = ds.at(-1) || d0, cov = coverOf(F, fs), gsd = Math.min(...fs.map(f => f.attributes.resolution || 1));
    const st = [...new Set(fs.map(f => f.attributes.state).filter(Boolean))].join('/');
    out.push({src: 'naip', id: String(y), date: d0, svc: `NAIP/NAIP${y}_CONUS`, ids: fs.map(f => f.attributes.objectid), gsd, cover: cov,
      months: [...new Set(ds.map(d => +d.slice(5, 7)))],
      label: `${y}${ds.length ? ' · ' + day(d0) + (d1 !== d0 ? ' – ' + day(d1) : '') : ''}`,
      info: `USDA NAIP · ${gsd} m · ${st ? st + ' · ' : ''}${ds.length ? 'flown ' + d0 + (d1 !== d0 ? ' to ' + d1 : '') : 'flown ' + y}${pct(cov)}`});
  });
  return out.concat(await napp);
}
async function nappList(F){
  const out = [];
  try {
    const fs = await agsQuery(F, 'NAIP/NAPP_1996_2003_CONUS', 'objectid,name,beginyear,endyear,dataset_name,resolution'), by = {};
    for(const f of fs){ const k = f.attributes.dataset_name || f.attributes.name; (by[k] = by[k] || []).push(f); }
    for(const [k, g] of Object.entries(by)){
      const a = g[0].attributes, y = a.beginyear || +(k.match(/(19|20)\d\d/) || [0])[0], cov = coverOf(F, g), cir = /CIR/i.test(k);
      if(!y) continue;
      out.push({src: 'naip', id: 'napp-' + k, date: String(y), svc: 'NAIP/NAPP_1996_2003_CONUS', ids: g.map(f => f.attributes.objectid), gsd: a.resolution || 1, cover: cov, months: [],
        label0: `${y} · NAPP${cir ? ' colour infrared' : ''}`,
        info0: `USGS NAPP (National Aerial Photography Program) · ${a.resolution || 1} m${cir ? ' · colour infrared: plants show red' : ''}${a.endyear && a.endyear !== y ? ' · ' + y + '–' + a.endyear : ''}`});
    }
  } catch(e){}
  return out.length ? agsProbeAll(F, out) : out;
}
async function naipList(F, early){                 // Planetary Computer (2010 on) first; the portal fills in other years
  const pcP = pcNaipList(F);
  pcP.then(L => early && early(L.slice())).catch(() => {});
  const [pc, geo] = await Promise.allSettled([pcP, geoNaipList(F)]);
  if(pc.status === 'rejected' && geo.status === 'rejected') throw pc.reason;
  const L = pc.status === 'fulfilled' ? pc.value : [], have = new Set(L.map(e => e.id));
  for(const e of geo.status === 'fulfilled' ? geo.value : []) if(!have.has(e.id)) L.push(e);
  return L;
}
const tidyName = k => k.replace(/^[A-Z]{2}_/, '').replace(/_?(19|20)\d\d(_\d+)?$/, '').replace(/_/g, ' ')
  .replace(/([a-z])([A-Z])/g, '$1 $2').trim();
async function usfsList(F){
  const [lo, la] = F.ll(F.W / 2, F.H / 2), where = la > 51 ? 'ak' : lo > -115.5 && lo < -102 && la > 31 && la < 38 ? 'sw' : '';
  const out = [];
  await pool(USFS.filter(u => u[3] === where), 4, async ([svc, kind, bands]) => {
    let fs = [];
    try { fs = await agsQuery(F, svc, 'objectid,name,beginyear,endyear,dataset_name,resolution,lowps'); } catch(e){ return; }
    const by = {};
    for(const f of fs){                           // skip coarse overview copies (their outlines cover far more than their picture) and NAIP copies
      const a = f.attributes, k = a.dataset_name || a.name;
      if(!k || (a.lowps || 0) > 2.5 || /NAIP/i.test(k)) continue;
      (by[k] = by[k] || []).push(f); }
    for(const [k, g] of Object.entries(by)){
      const a = g[0].attributes, y = a.beginyear || +(k.match(/(19|20)\d\d/) || [0])[0], cov = coverOf(F, g);
      if(!y || cov < .01) continue;
      const res = Math.min(...g.map(f => f.attributes.resolution || 1));
      out.push({src: 'usfs', id: `${svc}|${k}`, date: String(y), svc, ids: g.map(f => f.attributes.objectid), bands, gsd: res, cover: cov, months: [],
        label0: `${y} · ${tidyName(k)}`,
        info0: `US Forest Service ${kind} · ${res < 1 ? res.toFixed(2) : res} m · ${k.replace(/_/g, ' ')}${a.endyear && a.endyear !== y ? ' · ' + y + '–' + a.endyear : ''}`});
    }
  });
  return agsProbeAll(F, out);
}
async function agsProbeAll(F, L){                 // outlines of old film overstate it: measure the real picture on a 64 px sample
  await pool(L, 6, async e => {
    try {
      const p = {bbox: [F.L, F.B, F.L + F.W, F.B + F.H].join(','), bboxSR: F.u.epsg, imageSR: F.u.epsg, size: '64,64', format: 'png32',
        mosaicRule: JSON.stringify({mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: e.ids}), f: 'image'};
      if(e.bands) p.bandIds = e.bands;
      const r = await getOK(`${GEO}/${e.svc}/ImageServer/exportImage?${qs(p)}`), bm = await createImageBitmap(await r.blob());
      const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bm, 0, 0, 64, 64);
      const d = g.getImageData(0, 0, 64, 64).data; let n = 0;
      for(let i = 0; i < d.length; i += 4) if(d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] > 6) n++;
      e.cover = n / 4096;
    } catch(err){}                                  // no answer: keep the outline's figure
  });
  return L.filter(e => e.cover >= .01).map(e => Object.assign(e, {
    label: e.label0 + (e.cover < .985 ? ` · ${Math.max(1, Math.round(e.cover * 100))}%` : ''), info: e.info0 + pct(e.cover)}));
}
async function agsImage(F, e){
  const s = Math.max(e.gsd || 1, Math.max(F.W, F.H) / F.cap), pw = Math.max(16, Math.round(F.W / s)), ph = Math.max(16, Math.round(F.H / s));
  const whole = (e.cover || 0) > .985 && e.src === 'naip' && !e.label0;   // NAIP years fill their area; old film gets see-through edges
  const p = {bbox: [F.L, F.B, F.L + F.W, F.B + F.H].join(','), bboxSR: F.u.epsg, imageSR: F.u.epsg, size: `${pw},${ph}`, format: 'jpgpng',
    interpolation: 'RSP_BilinearInterpolation', mosaicRule: JSON.stringify({mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: e.ids}), f: 'image'};
  if(e.bands) p.bandIds = e.bands;
  const b = await retry(async () => { const r = await getOK(`${GEO}/${e.svc}/ImageServer/exportImage?${qs(p)}`);
    if(!/^image/.test(r.headers.get('content-type') || '')) throw new Error('the imagery portal sent no picture'); return r.blob(); });
  const c = document.createElement('canvas'); c.width = pw; c.height = ph;   // outside the flight comes back black (or clear): paint it the page's dark ground
  const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(await createImageBitmap(b), 0, 0, pw, ph);
  const im = g.getImageData(0, 0, pw, ph), t = im.data; let lo = 765, hi = 0;
  for(let i = 0; i < t.length; i += 4){
    const v = t[i] + t[i + 1] + t[i + 2];
    if(i % 388 === 0){ if(v < lo) lo = v; if(v > hi) hi = v; }
    if(!whole && (v <= 12 || t[i + 3] < 128)){ if(F.clear) t[i + 3] = 0; else { t[i] = 29; t[i + 1] = 32; t[i + 2] = 38; t[i + 3] = 255; } }
  }
  if(hi - lo < 12) throw new Error('this flight has no picture over this area');
  if(whole) return b;
  g.putImageData(im, 0, 0); return F.clear ? toClear(c) : toJpeg(c);
}

async function s2List(F, cloud){
  const body = {collections: ['sentinel-2-l2a'], bbox: F.bb, limit: 1000, sortby: [{field: 'datetime', direction: 'desc'}],
    fields: {include: ['id', 'geometry', 'properties.datetime', 'properties.eo:cloud_cover'], exclude: ['assets', 'links']}};
  if(cloud <= 100) body.query = {'eo:cloud_cover': {lt: cloud}};
  const by = new Map();
  for(const it of await stac(body, 4)){ const d = it.properties.datetime.slice(0, 10); if(!by.has(d)) by.set(d, []); by.get(d).push(it); }
  return [...by].map(([d, its]) => { const cc = Math.max(...its.map(i => i.properties['eo:cloud_cover'] || 0));
    return {src: 's2', id: d, date: d, months: [+d.slice(5, 7)], label: `${d} · ${cc < 1 ? '<1' : Math.round(cc)}% cloud`,
      info: 'Sentinel-2 (ESA Copernicus) · 10 m · the cloud figure is for the whole 110 km scene, so this spot may be clear or cloudy',
      items: its.map(i => ({id: i.id, geometry: i.geometry}))}; });
}

// Esri Wayback: web-map tiles; the tile map says which version each tile last changed in, so only real changes are listed
let wbRel = null;
const wbReleases = () => wbRel || (wbRel = jget(WB_CFG).then(c => Object.entries(c)
  .map(([k, v]) => ({rel: +k, date: ((v.itemTitle || '').match(/\d{4}-\d{2}-\d{2}/) || [''])[0], meta: v.metadataLayerUrl}))
  .filter(r => r.date && r.meta).sort((a, b) => b.date.localeCompare(a.date))).catch(e => { wbRel = null; throw e; }));
function wbZoom(F){                             // finest zoom the photo can use, keeping the tile mosaic under ~4600 px a side
  const C = 156543.034 * Math.cos((F.bb[1] + F.bb[3]) / 2 * Math.PI / 180), want = Math.max(F.W, F.H) / F.cap;
  let z = Math.min(19, Math.max(3, Math.ceil(Math.log2(C / want))));
  while(z > 3 && Math.max(F.W, F.H) / (C / 2 ** z) > 4600) z--;
  return {z, res: C / 2 ** z};
}
const merc = (lon, lat, z) => { const n = 256 * 2 ** z; return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2 * n]; };
const wbSample = F => [[.5, .5], [.15, .15], [.85, .15], [.15, .85], [.85, .85]].map(([a, b]) => F.ll(a * F.W, b * F.H));
async function wbList(F, prog){                 // quick (about a second): the versions where this area changed
  const R = await wbReleases(), {z} = wbZoom(F), zc = Math.min(z, 17), at = new Map(R.map((r, i) => [r.rel, i]));
  const sp = wbSample(F);
  const tiles = [...new Set(sp.map(([lo, la]) => merc(lo, la, zc).map(v => Math.floor(v / 256)).join('/')))];
  const seen = new Set();
  await Promise.all(tiles.map(async t => {       // walk back through the versions, jumping to where each tile last changed
    const [x, y] = t.split('/');
    for(let i = 0; i < R.length;){
      const j = await jget(`${WB}/MapServer/tilemap/${R[i].rel}/${zc}/${y}/${x}`);
      if(!j.data || !j.data[0]) break;
      const sel = (j.select && j.select[0]) || R[i].rel; seen.add(sel); prog(seen.size);
      i = Math.max(i, at.has(sel) ? at.get(sel) : i) + 1;
    }
  }));
  return R.filter(r => seen.has(r.rel)).map(r => ({src: 'wb', id: r.rel, z, date: r.date, rdate: r.date, meta: r.meta, months: [], wait: true,
    label: `Esri version ${r.date}`, info: `Esri Wayback ${r.date} · finding the day the photo was taken…`}));
}
async function wbDates(F, L, tick){             // slower (older Esri services can take 20 s): the day each photo was taken
  const layer = Math.max(0, Math.min(13, 23 - L[0].z)), sp = wbSample(F);
  const ymd = a => { const s = String(a.SRC_DATE || ''); return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : ''; };
  await pool(L, 16, async e => {
    const ask = (g, type) => jget(`${e.meta}/${layer}/query?${qs({geometry: JSON.stringify(g), geometryType: type, inSR: 4326, spatialRel: 'esriSpatialRelIntersects',
      outFields: 'SRC_DATE,SRC_RES,NICE_NAME,NICE_DESC', returnGeometry: false, f: 'json'})}`, undefined).then(j => (j.features || []).map(f => f.attributes)).catch(() => []);
    const [mid, all] = await Promise.all([ask({x: sp[0][0], y: sp[0][1], spatialReference: {wkid: 4326}}, 'esriGeometryPoint'),
      ask({points: sp, spatialReference: {wkid: 4326}}, 'esriGeometryMultipoint')]);
    const c = mid[0], d = c ? ymd(c) : '', more = [...new Set(all.map(ymd).filter(v => v && v !== d))].sort().reverse();
    Object.assign(e, {date: d || e.rdate, months: d ? [+d.slice(5, 7)] : [], wait: false,
      label: d ? `${d}${more.length ? ' + ' + more.length + ' more' : ''}` : `Esri version ${e.rdate}`,
      info: (c ? [c.NICE_NAME, c.SRC_RES ? (+c.SRC_RES).toFixed(2) + ' m' : '', c.NICE_DESC].map(v => String(v || '').trim()).filter(v => v && v !== 'NULL').join(' · ') + ' · ' : 'Capture date not given · ') +
        `Esri Wayback ${e.rdate}` + (more.length ? `. Parts of this area are from ${more.join(', ')}` : ''),
      same: d ? [d, ...more].join(',') : ''});
    tick();
  });
  L.sort((a, b) => b.date.localeCompare(a.date) || b.rdate.localeCompare(a.rdate));
  const seenDates = new Set();                   // the same photos put out again (colour fixes): keep the newest version
  return L.filter(e => !e.same || (!seenDates.has(e.same) && seenDates.add(e.same)));
}
async function wbImage(F, e, prog){
  const z = e.z, C = 156543.034 * Math.cos((F.bb[1] + F.bb[3]) / 2 * Math.PI / 180), res = C / 2 ** z;
  const P = (x, y) => { const [lo, la] = F.ll(x, y); return merc(lo, la, z); };
  const cs = [P(0, 0), P(F.W, 0), P(0, F.H), P(F.W, F.H)];
  const tx0 = Math.floor((Math.min(...cs.map(c => c[0])) - 2) / 256), tx1 = Math.floor((Math.max(...cs.map(c => c[0])) + 2) / 256);
  const ty0 = Math.floor((Math.min(...cs.map(c => c[1])) - 2) / 256), ty1 = Math.floor((Math.max(...cs.map(c => c[1])) + 2) / 256);
  const mc = document.createElement('canvas'); mc.width = (tx1 - tx0 + 1) * 256; mc.height = (ty1 - ty0 + 1) * 256;
  const mg = mc.getContext('2d', {willReadFrequently: true}), list = [];
  for(let ty = ty0; ty <= ty1; ty++) for(let tx = tx0; tx <= tx1; tx++) list.push([tx, ty]);
  let done = 0, ok = 0;
  await pool(list, 8, async ([tx, ty]) => {
    try { const b = await retry(async () => (await getOK(`${WB}/WMTS/1.0.0/default028mm/MapServer/tile/${e.id}/${z}/${ty}/${tx}`)).blob(), 3);
      mg.drawImage(await createImageBitmap(b), (tx - tx0) * 256, (ty - ty0) * 256); ok++; } catch(err){}
    prog(++done, list.length);
  });
  if(!ok) throw new Error('Esri sent no tiles');
  // web-map tiles -> this area's UTM grid: a 32 x 32 grid of exact points, bilinear in between
  const s = Math.max(res, Math.max(F.W, F.H) / F.cap), pw = Math.max(16, Math.round(F.W / s)), ph = Math.max(16, Math.round(F.H / s));
  const SW = mc.width, SH = mc.height, src = mg.getImageData(0, 0, SW, SH).data, G = 32, G1 = G + 1;
  const gx = new Float64Array(G1 * G1), gy = new Float64Array(G1 * G1);
  for(let j = 0; j <= G; j++) for(let i = 0; i <= G; i++){ const [x, y] = P(i / G * F.W, F.H - j / G * F.H); gx[j * G1 + i] = x - tx0 * 256 - .5; gy[j * G1 + i] = y - ty0 * 256 - .5; }
  const oc = document.createElement('canvas'); oc.width = pw; oc.height = ph;
  const og = oc.getContext('2d'), out = og.createImageData(pw, ph), o = out.data, rw = SW * 4;
  for(let r = 0; r < ph; r++){
    const v = (r + .5) / ph * G, j0 = Math.min(G - 1, v | 0), fv = v - j0;
    for(let c = 0; c < pw; c++){
      const u = (c + .5) / pw * G, i0 = Math.min(G - 1, u | 0), fu = u - i0, k = j0 * G1 + i0;
      const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
      const X = Math.min(SW - 1.001, Math.max(0, gx[k] * w00 + gx[k + 1] * w10 + gx[k + G1] * w01 + gx[k + G1 + 1] * w11));
      const Y = Math.min(SH - 1.001, Math.max(0, gy[k] * w00 + gy[k + 1] * w10 + gy[k + G1] * w01 + gy[k + G1 + 1] * w11));
      const x0 = X | 0, y0 = Y | 0, ax = X - x0, ay = Y - y0, p = y0 * rw + x0 * 4, q = (r * pw + c) * 4;
      for(let ch = 0; ch < 3; ch++)
        o[q + ch] = (src[p + ch] * (1 - ax) + src[p + 4 + ch] * ax) * (1 - ay) + (src[p + rw + ch] * (1 - ax) + src[p + rw + 4 + ch] * ax) * ay;
      o[q + 3] = 255;
    }
  }
  og.putImageData(out, 0, 0);
  return toJpeg(oc);
}

// one dated image cut to a frame. F = {u, L, B, W, H, cap, bb, ll}: UTM grid, SW corner, size in metres, most pixels a side,
// lon/lat box, and metres -> [lon, lat]. F.clear asks for see-through gaps in place of the page's dark ground.
function imgFetch(F, e, prog){
  return e.src === 'wb' ? wbImage(F, e, prog)
    : e.svc ? agsImage(F, e)
    : e.src === 'naip' ? pcImage(F, 'naip', e.items, {assets: 'image', asset_bidx: 'image|1,2,3', reproject: 'bilinear'}, e.gsd || .6, true)
    : pcImage(F, 'sentinel-2-l2a', e.items, {assets: 'visual', reproject: 'bilinear'}, 2.5, false);
}
