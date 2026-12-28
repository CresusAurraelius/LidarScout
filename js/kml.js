// ---------- KML / KMZ reading ----------
// Shared by index.html and ridgeline.html.
async function unzipKml(u8){                     // the main .kml inside a .kmz (a zip)
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder();
  let e = u8.length - 22; while(e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if(e < 0) throw new Error("it isn't a valid KMZ (zip) file");
  const n = dv.getUint16(e + 10, true), list = [];
  for(let k = 0, p = dv.getUint32(e + 16, true); k < n; k++){
    const nl = dv.getUint16(p + 28, true);
    list.push({name: td.decode(u8.subarray(p + 46, p + 46 + nl)), method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true)});
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const f = list.find(x => /(^|\/)doc\.kml$/i.test(x.name)) || list.find(x => /\.kml$/i.test(x.name));
  if(!f) throw new Error('there is no .kml inside the .kmz');
  const at = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true), data = u8.subarray(at, at + f.size);
  if(f.method === 0) return td.decode(data);
  if(f.method !== 8) throw new Error('the .kmz uses an unusual compression');
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
function parseKml(text){                         // placemarks with polygons (or paths, taken as closed outlines)
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if(doc.getElementsByTagName('parsererror').length) throw new Error("the KML couldn't be read");
  const all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];
  const coords = el => all(el, 'coordinates').flatMap(c => c.textContent.trim().split(/\s+/))
    .map(t => t.split(',').map(Number)).filter(c => isFinite(c[0]) && isFinite(c[1])).map(c => [c[1], c[0]]);
  const ring = r => { if(r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r.pop(); return r.length >= 3 ? r : null; };
  const shapes = [];
  all(doc, 'Placemark').forEach((pm, k) => {
    const nameEl = [...pm.children].find(c => c.localName === 'name'), name = (nameEl ? nameEl.textContent.trim() : '') || `Shape ${k + 1}`;
    let rings = all(pm, 'Polygon').flatMap(pg => ['outerBoundaryIs', 'innerBoundaryIs'].flatMap(t => all(pg, t).map(b => ring(coords(b))))).filter(Boolean);
    if(!rings.length) rings = all(pm, 'LineString').map(l => ring(coords(l))).filter(Boolean);
    if(rings.length) shapes.push({name: name.slice(0, 80), rings});
  });
  return shapes;
}
function readTracks(text, file){                 // lines and named points from KML or GPX: {tracks: [{name, paths: [[[lon, lat], ...]]}], points: [{name, lon, lat}]}
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if(doc.getElementsByTagName('parsererror').length) throw new Error("the file couldn't be read");
  const all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)], fine = p => Math.abs(p[0]) <= 180 && Math.abs(p[1]) < 85;
  const label = el => { const n = [...el.children].find(c => c.localName === 'name'); return n ? n.textContent.trim().slice(0, 80) : ''; };
  const nums = t => t.split(',').slice(0, 2).map(Number), at = p => [+p.getAttribute('lon'), +p.getAttribute('lat')];
  const tracks = [], points = [], add = (name, paths) => { paths = paths.map(p => p.filter(fine)).filter(p => p.length > 1); if(paths.length) tracks.push({name: name || file, paths}); };
  for(const pm of all(doc, 'Placemark')){
    add(label(pm), [...all(pm, 'LineString').map(l => all(l, 'coordinates').flatMap(c => c.textContent.trim().split(/\s+/)).map(nums)),
      ...all(pm, 'Track').map(t => all(t, 'coord').map(c => c.textContent.trim().split(/\s+/).slice(0, 2).map(Number)))]);
    const pt = all(pm, 'Point')[0], c = pt && all(pt, 'coordinates')[0];
    if(c && label(pm)){ const [lon, lat] = nums(c.textContent.trim()); if(fine([lon, lat])) points.push({name: label(pm), lon, lat}); }
  }
  for(const t of all(doc, 'trk')) add(label(t), all(t, 'trkseg').map(s => all(s, 'trkpt').map(at)));
  for(const t of all(doc, 'rte')) add(label(t), [all(t, 'rtept').map(at)]);
  for(const w of all(doc, 'wpt')) if(label(w)){ const [lon, lat] = at(w); points.push({name: label(w), lon, lat}); }
  return {tracks, points};
}
