// ---------- page state ----------
const CONT = [0, 1, 2, 5, 10, 20, 50, 100];     // metres; 0 = off
const REMESH = 12, NEAR_GLIDE = 300, REBASE = 20000;   // metres: rebuild the mesh, glide rather than jump, restart the local axes
const EYE = 1.65, REACH = SPECS[SPECS.length - 1].half;
const opt = {cont: +(store('ridgeStep') ?? 1), peaks: store('ridgePeaks') !== '0', crest: store('ridgeCrest') !== '0', hidden: store('ridgeHidden') !== '0', eye: +(store('ridgeEye') || EYE)};
let u = null, W0 = [0, 0], here = null;         // UTM zone, local corner, where you stand {lat, lon, x, y}
let layers = [], mesh = null, loadId = 0, res = null, resAt = null, peaks = [], peaksAt = null, fromKept = false;
let yaw = 0, pitch = 0, turn = 0, conv = 0, motion = false, inAR = false, glide = null;   // yaw: radians clockwise from grid north; conv: true north to grid north, degrees
let mFov = innerWidth < innerHeight ? 72 : 46;  // vertical field of view when the camera is off
const ftmi = m => m < 400 ? `${Math.round(m * FEET).toLocaleString('en-US')} ft` : `${(m / 1609.344).toFixed(m < 16000 ? 2 : 1)} mi`;
const ft = m => `${Math.round(m * FEET).toLocaleString('en-US')} ft`;
const compassPt = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
const zAt = (x, y) => { const g = groundAt(layers, x, y); return g + opt.eye - (mesh ? CURVE * ((x - mesh.x) ** 2 + (y - mesh.y) ** 2) : 0); };
let msgT; function say(t, ms = 5000){ $('msg').innerHTML = t; $('msg').hidden = !t; clearTimeout(msgT); if(t && ms) msgT = setTimeout(() => $('msg').hidden = true, ms); }

// ---------- standing somewhere ----------
function axes(lat, lon, x, y){                  // north corrections, and local axes that stay small
  const [nx, ny] = u.fwd(lon, lat + .001); conv = Math.atan2(nx - x, ny - y) / DEG; turn = declination(lat, lon) + conv;
  if(Math.hypot(x - W0[0], y - W0[1]) > REBASE || !here){
    const dx = W0[0] - Math.round(x), dy = W0[1] - Math.round(y); W0 = [Math.round(x), Math.round(y)];
    cam.position.x += dx; cam.position.y += dy; ground.position.x += dx; ground.position.y += dy;
    Photos.rings.forEach((r, i) => { if(r) groundMat.uniforms['r' + i].value.set(r.x - W0[0], r.y - W0[1], r.half, 1); });
  }
}
async function standAt(lat, lon, o = {}){       // go somewhere: o = {heading, pitch (degrees), quiet}
  const nu = utmFor(lat, lon), [x, y] = nu.fwd(lon, lat), first = !here || nu.epsg !== u.epsg;
  if(first){ here = null; Lidar.drop(); layers = []; mesh = null; res = null; ground.visible = false; Photos.rings.fill(null); RINGS.forEach((_, i) => setRing(i, null)); }
  u = nu; axes(lat, lon, x, y);
  const far = !here || Math.hypot(x - here.x, y - here.y) > NEAR_GLIDE;
  here = {lat, lon, x, y}; hideCard(); if(Fly.on) Fly.z = null;
  if(o.heading != null) yaw = (o.heading + conv) * DEG;
  if(o.pitch != null) pitch = o.pitch * DEG;
  if(far || !mesh) glide = null; else if(!o.quiet) glide = {x: cam.position.x, y: cam.position.y, z: cam.position.z, t: performance.now()};
  layers = layers.filter(l => centreOff(l, x, y) < l.nx * l.d / 2 * .9);
  if(first && !Photos.tok && !o.quiet) say('Loading the terrain here…', 0);
  placeCam(); remesh(); address();
  await loadGround(far);
}
function moveTo(lat, lon){                      // GPS: small steps, no fuss
  const [x, y] = u ? u.fwd(lon, lat) : [0, 0];
  if(!here || utmFor(lat, lon).epsg !== u.epsg || Math.hypot(x - here.x, y - here.y) > NEAR_GLIDE) return standAt(lat, lon, {quiet: true});
  here = {lat, lon, x, y}; redraw(); Lidar.focus(x, y);
  if(!mesh || Math.hypot(x - mesh.x, y - mesh.y) > REMESH) remesh();
  if(stale()) loadGround(false);
}
const missing = () => SPECS.filter(s => !(s.d < 10 && Lidar.on) && !layers.some(l => l.d === s.d && centreOff(l, here.x, here.y) < s.half * MOVE_ON));
const rough = () => SPECS.filter(s => layers.some(l => l.d === s.d && l.quick));   // first-look ground still to be replaced by USGS
const stale = () => (missing().length > 0 || rough().length > 0) && !loadGround.busy;

// ---------- loading ----------
async function loadGround(newPlace, quick = false){   // quick: only the ground that arrives fast, for while you fly
  const id = ++loadId, live = () => id === loadId, {lat, lon, x, y} = here;
  loadGround.busy = true; loadGround.quick = quick; loadGround.at = [x, y]; let need = missing().filter(s => !quick || s.tiles), fails = 0;
  if(need.length && !Fly.on){
    const kept = await findSpot(lat, lon); if(!live()) return;
    if(kept && kept.epsg === u.epsg){
      kept.layers.forEach(addLayer); peaks = kept.peaks || []; res = kept.res; fromKept = true;
      if(!Photos.rings.some(Boolean) || newPlace) kept.photos.forEach(p => { const r = {...p}; Photos.rings[p.i] = r; Photos.onRing(p.i, r); });
      say(''); need = missing(); remesh();
    } else fromKept = false;
  }
  chip(); const near = quick ? null : Lidar.begin(u, x, y).then(ok => { if(ok && live()){ res = {m: 1, good: true, label: '1 m lidar'}; resAt = [x, y]; chip(); contourLabel(); } return ok; });
  if(newPlace && !fromKept){ peaks = []; res = null; }
  if(!peaks.length && !quick) fetchPeaks(lat, lon).then(p => { if(live() || !peaks.length){ peaks = p; peaksAt = [x, y]; placePeaks(); } }).catch(() => {});
  const askRes = () => checkRes(boxAt(lat, lon, 400, 400, 2)).then(r => { if(live()){ res = r; resAt = [x, y]; chip(); contourLabel(); } }).catch(() => {});
  const asked = res || quick ? null : near.then(ok => ok || res ? null : askRes());
  const photos = quick ? null : fromKept && !navigator.onLine ? null : newPlace && !fromKept ? Photos.show(u, x, y, Photos.src, Photos.pick?.id) : Photos.follow(u, x, y);
  await Promise.all(need.map(async s => {
    if(!s.tiles && await near) return;           // streamed by js/ridge/lidar.js instead
    try { const l = await fetchLayer(u, x, y, s, () => !live()); if(!l || !live()) return; addLayer(l); say(''); remesh(); }
    catch(e){ console.warn('elevation', s.d, e); fails++; }
    if(live()) chip();
  }));
  if(!live()) return;
  if(!quick) for(const s of rough()){            // then the real thing for distant ground, one at a time so USGS keeps up
    chip();
    try { const l = await usgsLayer(specBox(u, x, y, s), () => !live()); if(!l || !live()) return; addLayer(l); remesh(); }
    catch(e){ console.warn('distant ground', s.d, e); if(!live()) return; }
  }
  loadGround.busy = loadGround.quick = false; loadGround.fails = fails; chip();
  if(!layers.length) return say(navigator.onLine ? 'The elevation services didn’t answer. Try again in a minute.' : 'No signal, and this spot isn’t kept on this device. Open it once at home to keep it.', 0);
  if(quick) return;
  await asked; if(live() && !res) await askRes();   // the USGS catalogue often misses the first call
  await photos; await Lidar.settled(); if(live() && need.length && !fails && !Photos.busy && !Fly.on) keepHere();
}
function addLayer(l){
  l.id = `${l.d}:${l.L}:${l.B}:${Math.random().toString(36).slice(2, 7)}`;
  layers = layers.filter(o => o.d !== l.d || o.mask); layers.push(l); layers.sort((a, b) => a.d - b.d || !!b.mask - !!a.mask); worker.postMessage({layer: l});
}
async function keepHere(){
  const near = peaks.map(p => [Math.hypot((p.lat - here.lat) * 111, (p.lon - here.lon) * 111 * Math.cos(here.lat * DEG)), p.name]).sort((a, b) => a[0] - b[0])[0];
  await keepSpot({lat: here.lat, lon: here.lon, name: near && near[0] < 8 ? 'Near ' + near[1] : `${here.lat.toFixed(4)}, ${here.lon.toFixed(4)}`, epsg: u.epsg, t: Date.now(), res, peaks,
    layers: [...layers.filter(l => !l.mask).map(({id, ...l}) => l), ...Lidar.on ? Lidar.clips.map((c, i) => Lidar.crop(c, SPECS[i].half)).filter(Boolean) : []].filter((l, i, L) => L.findLastIndex(o => o.d === l.d) === i), photos: Photos.rings.map((r, i) => r && {...r, i}).filter(Boolean)});
  renderKept();
}

// ---------- the mesh ----------
const worker = new Worker('js/ridge/mesh-worker.js');
let job = 0, building = false, again = false;
function remesh(){
  if(!layers.length || !here || groundAt(layers, here.x, here.y) !== groundAt(layers, here.x, here.y)) return;
  if(building){ again = true; return; }
  building = true;
  const far = layers[layers.length - 1];
  worker.postMessage({job: ++job, ids: layers.map(l => l.id), x: here.x, y: here.y, eyeH: Fly.on ? Fly.height() : opt.eye, ...MESH, rMax: Math.max(300, reachOf(far, here.x, here.y) - far.d * 2)});
}
worker.onmessage = ({data}) => {
  building = false;
  if(data.mesh){
    const m = mesh = data.mesh; setMesh(m, m.x - W0[0], m.y - W0[1]); ground.visible = true;
    if(!Fly.moving){ Routes.drape(layers, u, W0, m.x, m.y, opt.hidden); placePeaks(); }
    Fly.draw(); placeCam();
  }
  if(again){ again = false; remesh(); } redraw();
};
worker.onerror = e => { building = false; say('Drawing the terrain failed: ' + esc(e.message || 'worker error'), 0); };

// ---------- looking and moving ----------
const pt = new THREE.Vector3(), euler = new THREE.Euler(0, 0, 0, 'ZXY');
function placeCam(){                             // where the eye goes; glides there on short moves
  if(!here || !layers.length) return;
  let z = zAt(here.x, here.y); if(z !== z) return;
  if(Fly.on){ const g = z - opt.eye; if(Fly.z === null) Fly.z = groundAt(layers, here.x, here.y) + FLY_LIFT; z = g + Fly.height(); }
  pt.set(here.x - W0[0], here.y - W0[1], z);
  if(glide){
    const t = Math.min(1, (performance.now() - glide.t) / 700), e = t * t * (3 - 2 * t);
    cam.position.set(glide.x + (pt.x - glide.x) * e, glide.y + (pt.y - glide.y) * e, glide.z + (pt.z - glide.z) * e);
    if(t < 1) redraw(); else glide = null;
  } else if(Phone.watch !== null && cam.position.distanceTo(pt) < 40){ cam.position.lerp(pt, .12); if(cam.position.distanceTo(pt) > .03) redraw(); }
  else cam.position.copy(pt);
}
function aim(){
  if(motion){ const q = Phone.attitude(turn); if(q){ if(cam.quaternion.angleTo(q) > .5) cam.quaternion.copy(q); else cam.quaternion.slerp(q, .45); if(cam.quaternion.angleTo(q) > 2e-4) redraw(); return; } }
  cam.quaternion.setFromEuler(euler.set(Math.PI / 2 + pitch, 0, -yaw, 'ZXY'));
}
const FRAME = 43.27;                             // mm across a full 36 x 24 mm frame, corner to corner
const lensMm = () => FRAME / 2 / (Math.tan(cam.fov * DEG / 2) * Math.hypot(1, cam.aspect));     // same corner-to-corner angle as the screen
function setFov(){ cam.fov = inAR ? Phone.verticalFov($('cam')) : mFov; }
function zoom(f){
  if(inAR){ Phone.fov = Math.min(110, Math.max(20, Phone.fov * f)); store('longFov', Phone.fov.toFixed(1)); } else mFov = Math.min(95, Math.max(4, mFov * f));
  setFov(); redraw();
}
const fingers = new Map(); let downAt = null, moved = 0, spread = 0;
canvas.oncontextmenu = e => e.preventDefault();  // the right button looks around too
canvas.onpointerdown = e => { if(Fly.steering){ if(!e.button) Fly.click(innerWidth / 2, innerHeight / 2); return; } try { canvas.setPointerCapture(e.pointerId); } catch(x){} fingers.set(e.pointerId, [e.clientX, e.clientY]); if(fingers.size === 1){ downAt = e.button ? null : [e.clientX, e.clientY]; moved = 0; } else { downAt = null; spread = 0; } };
canvas.onpointermove = e => {
  if(Fly.steering) return turnBy(e.movementX, e.movementY);
  const p = fingers.get(e.pointerId); if(!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if(fingers.size === 2){ const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if(spread) zoom(spread / d); spread = d; return; }
  if(moved < 6) return;
  if(motion){ const k = cam.fov * DEG / innerHeight; if(Phone.align){ Phone.align(dx * k, dy * k); chip(); } }     // drag to line up with what you see
  else turnBy(-dx, -dy);                         // dragging pulls the scene along
  hideCard(); redraw();
};
function turnBy(dx, dy){                         // pixels right and down; slower when zoomed in
  const k = cam.fov * DEG / innerHeight;
  yaw += dx * k / Math.max(.3, Math.cos(pitch)); pitch = Math.max(-1.5, Math.min(1.5, pitch - dy * k)); address(); redraw();
}
canvas.onpointerup = canvas.onpointercancel = e => { fingers.delete(e.pointerId); spread = 0; if(downAt && moved < 6 && e.type === 'pointerup') tap(e.clientX, e.clientY); downAt = null; };
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * .0012)); }, {passive: false});
addEventListener('keydown', e => {
  if(e.code === 'Tab' && !e.altKey && !e.ctrlKey && Fly.key(e, true)) return e.preventDefault();
  if(/^(INPUT|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' || e.ctrlKey || e.metaKey || e.altKey || !here) return;
  if(Fly.key(e, true)) return e.preventDefault();
  if(e.code === 'KeyF' && !e.repeat) return Fly.on ? Fly.stop() : Fly.start();
  const k = e.key.toLowerCase(), step = e.shiftKey ? 30 : 6, go = {w: 0, arrowup: 0, s: Math.PI, arrowdown: Math.PI, a: -Math.PI / 2, d: Math.PI / 2}[k];
  if(k === 'arrowleft' || k === 'arrowright'){ yaw += (k === 'arrowleft' ? -1 : 1) * cam.fov * DEG * .08; address(); redraw(); }
  else if(go !== undefined) walk(step, heading() * DEG + conv * DEG + go);
  else if(k === 'k') setCont(opt.cont ? 0 : opt.last || 5);
  else if(k === '[' || k === ']') setCont(CONT[Math.max(0, Math.min(CONT.length - 1, CONT.indexOf(opt.cont) + (k === ']' ? 1 : -1)))]);
  else if(k === 'escape'){ Fly.pts = []; Fly.draw(); hideCard(); openSheet(''); }
  else return;
  e.preventDefault();
});
function walk(m, az){                            // a few steps along a bearing (grid)
  if(Phone.watch !== null) return;
  const x = here.x + m * Math.sin(az), y = here.y + m * Math.cos(az), [lon, lat] = u.inv(x, y);
  glide = {x: cam.position.x, y: cam.position.y, z: cam.position.z, t: performance.now()}; moveTo(lat, lon); address();
}
const heading = () => { cam.getWorldDirection(look); const up = Math.abs(look.z) > .97; return ((up ? yaw / DEG - conv : Math.atan2(look.x, look.y) / DEG - conv) % 360 + 360) % 360; };   // true
let addrT; function address(){                   // keep the web address pointing at this view
  if(inAR) return; clearTimeout(addrT);
  addrT = setTimeout(() => { if(!here || inAR) return; if(!motion) aim(); history.replaceState(null, '', `#at=${here.lat.toFixed(6)},${here.lon.toFixed(6)},${Math.round(heading())},${Math.round(pitch / DEG)}`); }, 400);
}

// ---------- each frame ----------
const names = [];
function placePeaks(){                           // which summits (and your named points) are really in view
  $('labels').textContent = ''; names.length = 0;
  if(!mesh || !layers.length) return;
  const add = (p, mine) => {
    let [x, y] = u.fwd(p.lon, p.lat); const D = Math.hypot(x - mesh.x, y - mesh.y);
    if(D > REACH || D < 60) return;
    let z = groundAt(layers, x, y); if(z !== z) return;
    if(!mine) for(let r = 30; r <= 210; r += 60) for(let a = 0; a < 12; a++){ const X = x + r * Math.sin(a / 1.91), Y = y + r * Math.cos(a / 1.91), h = groundAt(layers, X, Y); if(h > z + 1){ z = h; x = X; y = Y; } }   // map coordinates often miss the top
    const s = sightline(layers, mesh.x, mesh.y, mesh.ez, x, y, z + 4); if(s.block && s.block.over > s.D * .001) return;
    names.push({name: p.name, x, y, z, D, s: s.slope + (mine ? 9 : 0), v: new THREE.Vector3(x - W0[0], y - W0[1], z - CURVE * D * D)});
  };
  if(opt.peaks) peaks.forEach(p => add(p)); Routes.points.forEach(p => add(p, true));
  names.sort((a, b) => b.s - a.s); names.length = Math.min(names.length, 40);
  for(const n of names){ n.el = document.createElement('div'); n.el.append(n.name); const s = document.createElement('small'); s.textContent = `${ft(n.z)} · ${ftmi(n.D)}`; n.el.append(s); $('labels').append(n.el); }
  redraw();
}
const pv = new THREE.Vector3();
function drawNames(){
  const used = [];
  for(const n of names){
    pv.copy(n.v).project(cam); const x = (pv.x + 1) / 2 * innerWidth, y = (1 - pv.y) / 2 * innerHeight;
    const w = n.w || (n.w = n.el.offsetWidth), ok = pv.z < 1 && x > w * .3 && x < innerWidth - w * .3 && y > 96 && y < innerHeight - 40 && !used.some(q => Math.abs(q[0] - x) < (q[2] + w) / 2 + 6 && Math.abs(q[1] - y) < 40);
    n.el.style.visibility = ok ? '' : 'hidden';
    if(ok){ used.push([x, y, w]); n.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`; }
  }
}
function drawTape(h){
  const c = $('tape'), d = Math.min(2, devicePixelRatio), w = c.clientWidth, g = c.getContext('2d');
  if(c.width !== Math.round(w * d)){ c.width = Math.round(w * d); c.height = 30 * d; }
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, 30); g.textAlign = 'center'; g.font = '600 13px Barlow, sans-serif';
  const wide = 2 * Math.atan(Math.tan(cam.fov * DEG / 2) * cam.aspect) / DEG, k = innerWidth / wide, step = wide > 30 ? 15 : 5;
  for(let a = Math.ceil((h - w / 2 / k) / 5) * 5; a < h + w / 2 / k; a += 5){
    const x = w / 2 + (a - h) * k, n = (a % 360 + 360) % 360; g.fillStyle = '#ffffffcc'; g.fillRect(x, 22, 1, a % step ? 3 : 7);
    if(a % 45 === 0 || a % step === 0){ g.fillStyle = a % 45 ? '#ffffffb0' : '#fff'; g.fillText(a % 45 ? n : compassPt(n), x, 16); }
  }
  g.fillStyle = '#e2894b'; g.fillRect(w / 2 - 1, 19, 2, 11);
}
function frame(){
  requestAnimationFrame(frame); if(Fly.on) Fly.step(performance.now());
  if(!dirty) return; dirty = false;
  placeCam(); aim(); setFov(); render(); drawNames(); Fly.place();
  const h = heading(); drawTape(h); $('head').textContent = `${Math.round(h) % 360}° ${compassPt(h)}`; $('lens').textContent = inAR ? '' : `${Math.round(lensMm())} mm`;
}

// ---------- tapping the ground ----------
const dot = document.createElement('div'); dot.id = 'dot'; dot.hidden = true; document.body.append(dot);
let aimed = null;
function hideCard(){ $('card').hidden = dot.hidden = true; aimed = null; }
function rayAt(sx, sy){                          // the ground under a spot on the screen, or null for sky
  pv.set(sx / innerWidth * 2 - 1, 1 - sy / innerHeight * 2, .5).unproject(cam).sub(cam.position).normalize();
  return castRay(layers, cam.position.x + W0[0], cam.position.y + W0[1], cam.position.z, pv.x, pv.y, pv.z, REACH);
}
function tap(sx, sy){
  if(!mesh) return; if(Fly.on) return Fly.click(sx, sy);
  if(!$('sheet').hidden && innerWidth < 641) return openSheet('');
  let near = 22, hit = null;
  for(const s of Routes.spots){ pv.set(...s.p).project(cam); if(pv.z > 1) continue; const d = Math.hypot((pv.x + 1) / 2 * innerWidth - sx, (1 - pv.y) / 2 * innerHeight - sy); if(d < near){ near = d; hit = s; } }
  const ez = cam.position.z;
  if(hit){ aimed = {x: hit.x, y: hit.y, z: hit.z, title: Routes.list[hit.n].name}; showSight(); }
  else {
    const p = rayAt(sx, sy); if(!p) return hideCard();
    aimed = {...p, title: ''};
    const dz = p.z - (ez - opt.eye), slope = slopeAt(p.x, p.y);
    $('cardT').textContent = `${ftmi(p.r)} away · ${ft(p.z)}`;
    $('cardP').textContent = `${dz >= 0 ? '+' : '−'}${ft(Math.abs(dz))} from your feet · slope ${Math.round(slope)}° · ${p.cell} m elevation grid`;
    $('cardPlot').hidden = true; 
  }
  dot.style.left = sx + 'px'; dot.style.top = sy + 'px'; dot.hidden = $('card').hidden = false; $('cardGo').hidden = inAR;
}
function slopeAt(x, y){ const e = 1.5, g = (a, b) => groundAt(layers, x + a, y + b); return Math.atan(Math.hypot(g(e, 0) - g(-e, 0), g(0, e) - g(0, -e)) / (2 * e)) / DEG; }
function showSight(){                            // can you see this point of the route, and if not, what is in the way
  const s = sightline(layers, cam.position.x + W0[0], cam.position.y + W0[1], cam.position.z, aimed.x, aimed.y, aimed.z + ROUTE_LIFT), b = s.block;
  $('cardT').textContent = aimed.title;
  $('cardP').textContent = `${ftmi(s.D)} away · ${ft(aimed.z)}. ` + (!b ? 'In clear view.' : b.over < 1 ? 'Right at the edge: too close to call.' : `Hidden by ground ${ftmi(b.r)} away that stands ${ft(b.over)} above your line of sight.`) + ' Trees aren’t counted.';
   $('card').hidden = false; const c = $('cardPlot'); c.hidden = false;
  const d = Math.min(2, devicePixelRatio), w = c.clientWidth, h = c.clientHeight, g = c.getContext('2d'); c.width = w * d; c.height = h * d; g.scale(d, d);
  let lo = Infinity, hi = -Infinity; for(const [, z] of s.pts){ lo = Math.min(lo, z); hi = Math.max(hi, z); } const eye = cam.position.z, end = eye + s.slope * s.D; lo = Math.min(lo, end); hi = Math.max(hi, eye, end);
  const X = r => 5 + r / s.D * (w - 10), Y = z => h - 6 - (z - lo) / (hi - lo || 1) * (h - 14);
  g.fillStyle = '#4d5b57'; g.beginPath(); g.moveTo(X(0), h); s.pts.forEach(([r, z]) => g.lineTo(X(r), Y(z))); g.lineTo(X(s.D), h); g.fill();
  g.strokeStyle = b ? '#ff9a6b' : '#c3ff49'; g.lineWidth = 2; g.setLineDash(b ? [5, 4] : []); g.beginPath(); g.moveTo(X(0), Y(eye)); g.lineTo(X(s.D), Y(end)); g.stroke();
}
$('cardX').onclick = hideCard;
$('cardGo').onclick = () => { if(!aimed) return; const [lon, lat] = u.inv(aimed.x, aimed.y); standAt(lat, lon); };

// ---------- contours, surface, status ----------
function setCont(v){
  if(opt.cont) opt.last = opt.cont; if(v !== opt.cont) store('ridgeStep', v); opt.cont = v; $('cStep').value = CONT.indexOf(v);
  groundMat.uniforms.cont.value = v ? 1 : 0; if(v) groundMat.uniforms.cint.value = v; contourLabel(); redraw();
}
function contourLabel(){ const rough = opt.cont && opt.cont < 5 && res && res.m > 3; $('cOut').textContent = opt.cont ? `${opt.cont} m${rough ? ' *' : ''}` : 'off'; $('cOut').title = rough ? `The elevation here is ${Math.round(res.m)} m data: lines this fine are filled in between points.` : ''; }
const fineLabel = () => { $('fineOut').textContent = ftmi(Lidar.reach); $('fine').value = FINE_STEPS.indexOf(Lidar.reach); };
$('fine').max = FINE_STEPS.length - 1; fineLabel();
$('fine').oninput = e => { $('fineOut').textContent = ftmi(FINE_STEPS[+e.target.value]); };
$('fine').onchange = e => { Lidar.setReach(FINE_STEPS[+e.target.value]); fineLabel(); chip(); };
$('cStep').oninput = e => setCont(CONT[+e.target.value]);
function setFill(v){ $('fill').value = v; $('fOut').textContent = v + '%'; groundMat.uniforms.fill.value = v / 100; store('ridgeFill', v); redraw(); }
$('fill').oninput = e => setFill(+e.target.value);
function chip(){
  const t = [], need = here ? missing().filter(s => !layers.some(l => l.d === s.d)) : [];
  if(inAR || Phone.watch !== null){ const f = Phone.fix; t.push(f ? `GPS ±${ft(f.acc)}${f.acc > 20 ? ' <span class="warn">rough</span>' : ''}` : 'Waiting for GPS…'); }
  if(Fly.on && layers.length) t.push(`Free move · ${ft(Fly.height())} above ground`, Fly.steering ? 'Tab for the menus' : 'Tab to steer with the mouse');
  if(motion) t.push(Phone.locked ? 'North: lined up by you' : Phone.compass === 'live' ? 'North: phone compass' : performance.now() - Phone.start > 3000 ? '<span class="warn">No compass. Drag to line up.</span>' : 'Finding north…');
  if(loadGround.busy && need.length) t.push(`${need.every(s => !s.tiles) ? 'Sharpening: waiting on USGS for' : 'Loading'} ${need.map(s => s.d + ' m').join(' and ')} terrain…`);
  else if(Lidar.on && !Lidar.idle()) t.push('Loading 1 m lidar…');
  else if(loadGround.busy && !loadGround.quick && rough().length) t.push('Sharpening distant ground…');
  else if(loadGround.fails) t.push('<span class="warn">Some elevation didn’t load; using coarser ground.</span>');
  if(res) t.push(`<b>${esc(res.label)}</b>${opt.cont && opt.cont < 5 && res.m > 3 ? ' <span class="warn">* fine contours are filled in</span>' : ''}`);
  if(!inAR && Photos.src !== 'none') t.push(Photos.busy ? 'Loading photo…' : esc(Photos.rings[1]?.label || Photos.rings[0]?.label || ''));
  if(!inAR && Photos.failed) t.push(`<span class="warn">${esc(Photos.failed)}</span>`);
  if(fromKept) t.push('Using the copy on this device');
  $('chip').innerHTML = t.filter(Boolean).join('<br>');
}
Photos.onRing = async (i, r) => {
  if(!r) { setRing(i, null); return redraw(); }
  try { const bm = await createImageBitmap(r.blob, {imageOrientation: 'flipY', premultiplyAlpha: 'none'}); if(Photos.rings[i] !== r) return bm.close();
    const t = new THREE.Texture(bm); t.format = THREE.RGBAFormat; t.flipY = false; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    t.onUpdate = () => { bm.close(); t.onUpdate = null; }; setRing(i, t, r.x - W0[0], r.y - W0[1], r.half); redraw(); }
  catch(e){ console.warn('photo', e); }
};
Photos.onChange = () => {
  chip(); $('pSrc').value = Photos.src; $('pNav').hidden = Photos.src === 'none' || Photos.src === 'auto' || !Photos.list.length;
  $('pDate').innerHTML = Photos.list.map(e => `<option value="${esc(String(e.id))}">${esc(e.label)}</option>`).join('');
  const i = Photos.list.indexOf(Photos.pick); if(i >= 0) $('pDate').selectedIndex = i;
  $('pOld').disabled = i >= Photos.list.length - 1; $('pNew').disabled = i <= 0;
  $('pInfo').innerHTML = Photos.busy ? 'Loading…' : (Photos.failed ? `<span style="color:#ffc48e">${esc(Photos.failed)}</span> ` : '') + esc(Photos.pick?.info || '');
  groundMat.uniforms.photo.value = Photos.src === 'none' ? 0 : 1;
};
$('pSrc').innerHTML = Object.entries(PHOTO_SRC).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('pSrc').onchange = e => { store('ridgeSrc', e.target.value); here && usePhoto(e.target.value); };
async function usePhoto(src, id){                // picked by hand: show it, then keep it with this spot
  const at = here; await Photos.show(u, here.x, here.y, src, id);
  if(at === here && !Photos.busy && !loadGround.busy && !missing().length && !Fly.on) keepHere();
}
const pickDate = i => { const e = Photos.list[i]; if(e) usePhoto(Photos.src, e.id); };
$('pDate').onchange = e => pickDate(e.target.selectedIndex);
$('pOld').onclick = () => pickDate(Photos.list.indexOf(Photos.pick) + 1); $('pNew').onclick = () => pickDate(Photos.list.indexOf(Photos.pick) - 1);
$('oPeaks').checked = opt.peaks; $('oCrest').checked = opt.crest; $('oHidden').checked = opt.hidden; $('oEye').value = opt.eye;
$('oPeaks').onchange = e => { opt.peaks = e.target.checked; store('ridgePeaks', +opt.peaks); placePeaks(); };
$('oCrest').onchange = e => { opt.crest = e.target.checked; store('ridgeCrest', +opt.crest); if(crest) crest.visible = opt.crest; redraw(); };
$('oEye').onchange = e => { opt.eye = Math.min(120, Math.max(.5, +e.target.value || EYE)); e.target.value = opt.eye; store('ridgeEye', opt.eye); remesh(); redraw(); };

// ---------- panels: map, routes ----------
let tab = '', lmap = null, pin = null, drawn = null, chosen = null;
function openSheet(t){
  tab = tab === t ? '' : t; $('sheet').hidden = !tab; hideCard();
  document.querySelectorAll('[data-tab]').forEach(e => e.hidden = e.dataset.tab !== tab);
  document.querySelectorAll('[data-open]').forEach(b => b.setAttribute('aria-pressed', b.dataset.open === tab));
  if(innerWidth < 641) $('dock').hidden = !!tab;
  if(tab === 'map') openMap(); if(tab === 'route') renderRoutes();
}
document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openSheet(b.dataset.open));
$('sheetX').onclick = () => openSheet('');
function openMap(){
  if(!lmap){
    const v = here ? [here.lat, here.lon, 14] : JSON.parse(store('mapView') || '[39,-98,4]');
    lmap = L.map('lmap', {maxZoom: 18, zoomControl: innerWidth > 640}).setView([v[0], v[1]], v[2]);
    const t = n => L.tileLayer(`https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`, {maxNativeZoom: 16, maxZoom: 18, attribution: 'USGS'});
    const topo = t('USGSTopo').addTo(lmap); L.control.layers({Topo: topo, Photo: t('USGSImageryOnly')}).addTo(lmap);
    drawn = L.layerGroup().addTo(lmap); lmap.on('click', e => choose(e.latlng.lat, e.latlng.lng));
  }
  drawn.clearLayers(); Routes.list.filter(r => r.on).forEach(r => r.paths.forEach(p => L.polyline(p.map(([a, b]) => [b, a]), {color: r.colour, weight: 4}).addTo(drawn)));
  if(here) L.circleMarker([here.lat, here.lon], {radius: 7, color: '#14171c', fillColor: '#fff', fillOpacity: 1, interactive: false}).addTo(drawn);
  lmap.invalidateSize(); if(here && !chosen) lmap.setView([here.lat, here.lon], Math.max(13, lmap.getZoom())); renderKept();
}
function choose(lat, lon){
  chosen = {lat, lon}; if(pin) pin.setLatLng([lat, lon]); else { pin = L.marker([lat, lon], {draggable: true, icon: L.divIcon({className: '', html: '<div class="pin"></div>', iconSize: [18, 18]})}).addTo(lmap); pin.on('drag', e => chosen = {lat: e.latlng.lat, lon: e.latlng.lng}); }
  $('goPin').disabled = false; $('goPin').textContent = 'Stand here';
}
const go = (lat, lon, o) => { if(inAR) leaveAR(); Phone.stopGps(); chosen = null; if(pin){ pin.remove(); pin = null; } $('goPin').disabled = true; $('goPin').textContent = 'Tap the map to choose a spot'; if(tab) openSheet(''); return standAt(lat, lon, o); };
$('goPin').onclick = () => chosen && go(chosen.lat, chosen.lon, {pitch: 0});
$('goForm').onsubmit = e => { e.preventDefault(); const m = $('goIn').value.match(/(-?\d+(?:\.\d+)?)[°,\s]+(-?\d+(?:\.\d+)?)/); if(!m || Math.abs(m[1]) > 85 || Math.abs(m[2]) > 180) return say('Type it like 35.2086, -106.4577'); go(+m[1], +m[2], {pitch: 0}); };
$('goGps').onclick = () => {
  if(tab) openSheet(''); say('Finding you…', 0); if(!navigator.geolocation) return say('This browser doesn’t give a location.');
  navigator.geolocation.getCurrentPosition(p => { say(''); go(p.coords.latitude, p.coords.longitude, {pitch: 0}); }, e => say(e.code === 1 ? 'Location is turned off for this page.' : 'No GPS fix. Try again outside.'), {enableHighAccuracy: true, timeout: 20000});
};
function renderKept(){
  const L = spotList(); $('kept').innerHTML = L.length ? '<h2 style="margin-top:6px">On this device, no signal needed</h2>' + L.map((s, i) => `<div class="item"><button class="open" data-i="${i}">${esc(s.name)}</button><span style="flex:none;color:var(--mute)">${s.mb} MB</span><button data-x="${i}" aria-label="Remove ${esc(s.name)}">×</button></div>`).join('') : '<p>Every spot you open is kept on this device, newest ' + KEEP_SPOTS + ', so it works without signal later.</p>'; $('kept').insertAdjacentHTML('beforeend', `<p>${esc(offline)}</p>`);
  $('kept').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const s = L[b.dataset.i]; go(s.lat, s.lon, {pitch: 0}); });
  $('kept').querySelectorAll('[data-x]').forEach(b => b.onclick = () => { dropSpot(L[b.dataset.x].k); renderKept(); });
}
function redrape(){ if(mesh) Routes.drape(layers, u, W0, mesh.x, mesh.y, opt.hidden); placePeaks(); Routes.keep(); redraw(); }
function renderRoutes(){
  $('rList').innerHTML = Routes.list.map((r, i) => `<div class="item"><input type="checkbox" data-on="${i}" ${r.on ? 'checked' : ''} aria-label="Show"><input type="color" data-c="${i}" value="${r.colour}" aria-label="Colour"><span>${esc(r.name)}</span><button data-go="${i}">Go</button><button data-x="${i}" aria-label="Remove">×</button></div>`).join('');
  const each = (a, f) => $('rList').querySelectorAll(`[data-${a}]`).forEach(b => f(b, Routes.list[b.dataset[a]], +b.dataset[a]));
  each('on', (b, r) => b.onchange = () => { r.on = b.checked; redrape(); }); each('c', (b, r) => b.onchange = () => { r.colour = b.value; redrape(); });
  each('x', (b, r, i) => b.onclick = () => { Routes.list.splice(i, 1); if(!Routes.list.length) Routes.points = []; renderRoutes(); redrape(); });
  each('go', (b, r) => b.onclick = () => { const p = r.paths[0], m = p[p.length >> 1], n = p[Math.min(p.length - 1, (p.length >> 1) + Math.ceil(p.length / 20))]; go(m[1], m[0], {pitch: 0, heading: Math.atan2((n[0] - m[0]) * Math.cos(m[1] * DEG), n[1] - m[1]) / DEG}); });
}
async function addFiles(files){
  for(const f of files) try { const g = await Routes.add(f); $('rInfo').textContent = `Added ${g.tracks.length} route${g.tracks.length === 1 ? '' : 's'}${g.points.length ? ` and ${g.points.length} named point${g.points.length === 1 ? '' : 's'}` : ''}.`; } catch(e){ $('rInfo').textContent = `Couldn’t use ${f.name}: ${e.message}.`; }
  if(tab !== 'route') openSheet('route'); else renderRoutes();
  redrape(); if(!here && Routes.list.length) $('rList').querySelector('[data-go]').click();
}
$('rFile').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('oHidden').onchange = e => { opt.hidden = e.target.checked; store('ridgeHidden', +opt.hidden); Routes.group.children.forEach(o => { if(o.userData.dashed) o.visible = opt.hidden; }); redraw(); };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); if(e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });

// ---------- motion and augmented reality ----------
function endMotion(){ const h = heading(); cam.getWorldDirection(look); motion = false; Phone.still(); yaw = (h + conv) * DEG; pitch = Math.asin(Math.max(-1, Math.min(1, look.z))); $('bMotion').setAttribute('aria-pressed', false); chip(); redraw(); }
$('bMotion').onclick = async () => {
  if(motion) return endMotion();
  try { await Phone.motion(); motion = true; $('bMotion').setAttribute('aria-pressed', true); say('Turn the phone to look around.', 2500); setTimeout(chip, 3200); chip(); } catch(e){ say(esc(e.message)); }
};
$('bNorth').onclick = () => { Phone.recompass(); chip(); redraw(); };
$('bAR').onclick = () => inAR ? leaveAR() : enterAR();
async function enterAR(){
  Fly.stop();
  if(tab) openSheet(''); hideCard();
  let mute = ''; const was = motion;             // motion first: iPhones only ask straight from the tap. Without it you steer by dragging.
  try { if(!motion) await Phone.motion(); motion = true; } catch(e){ mute = e.message; }
  try { await Phone.openCamera($('cam')); } catch(e){ if(motion && !was) endMotion(); return say(e.name === 'NotAllowedError' ? 'The camera is turned off for this page. Allow it and try again.' : esc(e.message)); }
  inAR = true; document.body.classList.add('ar'); $('cam').hidden = false; $('bAR').textContent = 'Exit AR'; $('bAR').setAttribute('aria-pressed', true);
  sky.visible = false; const U = groundMat.uniforms; U.ar.value = 1; U.ink.value.set(0xd8ff7a); crestMat.uniforms.col.value.set(0xffffff); crestMat.uniforms.op.value = .9; crestMat.uniforms.w.value = 2;
  setFill(+(store('ridgeFill') ?? 12)); resize();
  Phone.onFix = f => { if(f.acc < 60){ moveTo(f.lat, f.lon); if(mesh) say(''); } chip(); }; Phone.onState = t => { if(!Phone.fix) say(t, 0); };
  try { Phone.gps(); } catch(e){ say(esc(e.message)); }
  say(mute ? esc(mute) + ' Until then, drag to look around.' : here ? 'Drag to line the ridges up with the real ones. Pinch if they’re the wrong size.' : 'Finding you…', here ? 7000 : 0); chip();
}
function leaveAR(){
  Phone.closeCamera($('cam')); Phone.stopGps(); inAR = false; document.body.classList.remove('ar'); $('cam').hidden = true; $('bAR').textContent = 'AR'; $('bAR').setAttribute('aria-pressed', false);
  sky.visible = true; const U = groundMat.uniforms; U.ar.value = 0; U.ink.value.set(0x0b0d10); crestMat.uniforms.col.value.set(0x14181d); crestMat.uniforms.op.value = .55; crestMat.uniforms.w.value = 1.3;
  if(motion) endMotion(); say(''); address(); resize();
}
$('cam').onloadedmetadata = $('cam').onresize = () => { setFov(); redraw(); };
document.addEventListener('visibilitychange', async () => { if(!document.hidden && inAR){ $('cam').play().catch(() => {}); try { Phone.wake = await navigator.wakeLock?.request('screen'); } catch(e){} } });
setInterval(() => (motion || loadGround.busy || Lidar.on || Fly.on) && chip(), 1500);

// ---------- start ----------
addEventListener('resize', resize); screen.orientation?.addEventListener?.('change', () => setTimeout(resize, 150));
function fromAddress(){                          // #at=lat,lon,heading,pitch
  const m = location.hash.match(/at=(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?(?:,(-?[\d.]+))?/); if(!m) return false;
  go(+m[1], +m[2], {heading: +(m[3] || 0), pitch: +(m[4] || 0)}); return true;
}
addEventListener('hashchange', fromAddress);
setCont(CONT.includes(opt.cont) ? opt.cont : 1); setFill(+(store('ridgeFill') ?? 12)); resize(); frame();
dropOldSpots(); Photos.src = PHOTO_SRC[store('ridgeSrc')] ? store('ridgeSrc') : 'none'; Photos.onChange();
Routes.restore().finally(() => { if(!fromAddress()) openSheet('map'); });
let offline = 'Getting this page ready to open without signal…';   // shown under the map
const offlineNote = t => { offline = t; if(tab === 'map') renderKept(); };
if('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('ridgeline-sw.js', {scope: 'ridgeline.html'}).then(async () => {
  const box = await caches.open('ridgeline-shell');              // everything this page needs, ready for no signal
  const urls = [location.pathname, 'js/ridge/mesh-worker.js', 'js/ridge/lidar-worker.js', 'ridgeline.webmanifest', ...[...document.scripts].map(s => s.src).filter(Boolean), ...[...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href)];
  const got = await Promise.all(urls.map(v => box.add(new URL(v, location.href).href).then(() => true, () => /fonts\./.test(v))));
  offlineNote(got.every(Boolean) ? 'Ready: this page opens without signal on this device.' : 'Not ready for no signal yet. Reload once while you have a connection.');
}).catch(e => { console.warn('offline', e); offlineNote('This browser can’t open the page without signal. Try Chrome or Safari.'); });
else offline = 'This browser can’t open the page without signal.';
