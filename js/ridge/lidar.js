// ---------- lidar: 1 m ground streamed as you move ----------
// USGS keeps its 1 m models as 10 km files in open storage, cut into small blocks with 2 m, 4 m, ... versions inside. Reading just the
// blocks around you, straight from there, takes a fraction of a second each. The elevation service (js/usgs.js) is the stand-in.
const FINE_STEPS = PHONE ? [200, 300, 500, 750, 1000] : [300, 500, 750, 1000, 1500, 2000];   // metres out: the slider's stops
const FINE_START = PHONE ? 500 : 1000, MID_REACH = PHONE ? 2000 : 4000;     // 1 m out to the first, 4 m out to the second
const CLIP_STEP = 64;                           // cells the window slides at a time
const AT_ONCE = PHONE ? 4 : 6, HOLD = PHONE ? 30 : 140;     // downloads at a time; unpacked blocks kept for reuse (1 MB each)
const CELL = 10000, NAMES_DAYS = 30, SURVEYS = 4, EMPTY = -9999;
const TNM = 'https://tnmaccess.nationalmap.gov/api/v1/products';
const ASK_AT = [0, 1500, 4000, 8000], ASK_LONGEST = 15000, EMPTIES = 3;     // the list sometimes hangs or wrongly says "nothing here": ask again at these times (ms), believe the third "nothing"

const Lidar = {
  on: false, u: null, reach: FINE_STEPS.includes(+store('ridgeFine')) ? +store('ridgeFine') : FINE_START, clips: [], cells: new Map(), state: new Map(), kept: new Map(),
  at: [0, 0], busy: 0, left: 0, due: 0, last: 0, turn: 0, waiting: [], crew: [],

  // which files cover a 10 km square, newest first
  cell(ix, iy){
    const u = this.u, key = `${u.epsg}/${ix}/${iy}`; let c = this.cells.get(key);
    if(!c){ c = {ix, iy, files: null}; this.cells.set(key, c);
      c.ready = this.look(u, ix, iy, key).then(f => { c.files = f; return f; }, e => { console.warn('lidar list', e); setTimeout(() => this.cells.delete(key), 30000); return c.files = []; }); }
    return c;
  },
  list(bbox){                                    // first real answer wins
    const url = `${TNM}?${qs({datasets: 'Digital Elevation Model (DEM) 1 meter', bbox: bbox.map(v => v.toFixed(5)).join(','), max: 200})}`;
    return new Promise((ok, no) => {
      let over = false, empty = 0, left = ASK_AT.length;
      const end = (f, v) => { over = true; f(v); };
      for(const ms of ASK_AT) setTimeout(async () => {
        if(over) return;
        try { const {items} = await (await getOK(url, {signal: AbortSignal.timeout(ASK_LONGEST)})).json(); if(over) return; if(items?.length) return end(ok, items); if(items) empty++; } catch(e){ if(over) return; }
        left--; if(empty >= EMPTIES) end(ok, []); else if(!left) end(no, new Error('no answer'));
      }, ms);
    });
  },
  // USGS's list has holes: files that exist but aren't in it. So ask about the squares around too, and try every survey found there on this one.
  async look(u, ix, iy, key){
    const old = await cacheGet('files:' + key), spot = `x${ix}y${iy + 1}_`;
    let list = old && Date.now() - old.t < NAMES_DAYS * 864e5 ? old.list : null, sure = true;
    const heads = await Promise.all((list || await this.names(u, ix, iy, spot)).map(async ({url, guess}) => {
      try { return await this.head(url); } catch(e){ if(!guess || !e.gone) console.warn('lidar file', url, e); if(!e.gone) sure = false; return null; }
    }));
    const good = heads.filter(h => h && h.epsg % 100 === u.epsg % 100).slice(0, SURVEYS);
    if(!good.length && !sure) throw new Error('no file could be read');
    if(!list && sure && good.length) cachePut('files:' + key, {t: Date.now(), list: good.map(h => ({url: h.url}))});
    return good;
  },
  async names(u, ix, iy, spot){                  // newest first; guess = not listed for this square, only next door
    const c = [[-.98, -.98], [1.98, -.98], [-.98, 1.98], [1.98, 1.98]].map(([a, b]) => u.inv((ix + a) * CELL, (iy + b) * CELL)), lo = c.map(p => p[0]), la = c.map(p => p[1]), out = new Map();
    const items = await this.list([Math.min(...lo), Math.min(...la), Math.max(...lo), Math.max(...la)]);
    for(const {downloadURL: at, publicationDate: day} of items){
      if(!/x\d+y\d+_[^/]*\.tif$/i.test(at || '')) continue;
      const url = at.replace(/x\d+y\d+_(?=[^/]*$)/i, spot), had = out.get(url); out.set(url, {url, day: String(day), guess: url !== at && (!had || had.guess)});
    }
    return [...out.values()].sort((a, b) => a.guess - b.guess || b.day.localeCompare(a.day)).slice(0, 12).sort((a, b) => b.day.localeCompare(a.day));
  },
  async head(url){                               // the file's own table of contents
    const parts = [], grab = async (off, len) => {
      let p = parts.find(p => off >= p.off && off + len <= p.off + p.b.byteLength);
      if(!p){ const r = await retry(async () => { const r = await fetch(url, {headers: {Range: `bytes=${off}-${off + Math.max(len, 65536) - 1}`}}); if(r.status === 404 || r.status === 403) return null; if(r.status !== 206) throw new Error('storage answered ' + r.status); return r.arrayBuffer(); }, 3); if(!r) throw Object.assign(new Error('no such file'), {gone: true}); p = {off, b: r}; parts.push(p); }
      return new DataView(p.b, off - p.off, Math.min(len, p.b.byteLength - (off - p.off)));
    };
    const top = await grab(0, 8), le = top.getUint16(0) === 0x4949; if(top.getUint16(2, le) !== 42) throw new Error('not a plain TIFF');
    const size = {1: 1, 2: 1, 3: 2, 4: 4, 12: 8}, read = {1: 'getUint8', 3: 'getUint16', 4: 'getUint32', 12: 'getFloat64'}, levels = [];
    for(let p = top.getUint32(4, le), g = 0; p && g < 12; g++){
      const n = (await grab(p, 2)).getUint16(0, le), d = await grab(p + 2, n * 12 + 4), t = {};
      for(let i = 0; i < n; i++){
        const e = i * 12, tag = d.getUint16(e, le), ty = d.getUint16(e + 2, le), c = d.getUint32(e + 4, le), sz = size[ty] * c;
        if(![254, 256, 257, 258, 259, 317, 322, 323, 324, 325, 339, 33550, 33922, 34735, 42113].includes(tag) || !sz) continue;
        const v = sz > 4 ? await grab(d.getUint32(e + 8, le), sz) : new DataView(d.buffer, d.byteOffset + e + 8, 4);
        t[tag] = ty === 2 ? String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, c)).replace(/\0/g, '') : Array.from({length: c}, (_, k) => v[read[ty]](k * size[ty], le));
      }
      p = d.getUint32(n * 12, le); if(!((t[254]?.[0] || 0) & 4) && t[324]) levels.push(t);
    }
    const f = levels[0]; if(!f || f[258][0] !== 32 || f[339]?.[0] !== 3) throw new Error('not a tiled float file');
    const keys = f[34735] || [], key = id => { for(let i = 4; i < keys.length; i += 4) if(keys[i] === id) return keys[i + 3]; };
    const half = key(1025) === 2 ? .5 : 0, step = Math.round(f[33550][0] * 1000) / 1000;
    return {url, epsg: key(3072), W: f[33922][3] - half * step, N: f[33922][4] + half * step, step, levels: levels.map(t => ({d: Math.round(f[256][0] / t[256][0]) * step, w: t[256][0], h: t[257][0],
      tw: t[322][0], th: t[323][0], cols: Math.ceil(t[256][0] / t[322][0]), off: t[324], len: t[325], cmp: t[259][0], pred: t[317]?.[0] || 1})), little: le, nodata: Math.fround(parseFloat(f[42113] ?? 'NaN'))};
  },

  // Start here. true = there are lidar files under you and they are on their way
  async begin(u, x, y){
    if(!this.u || u.epsg !== this.u.epsg){ this.drop(); this.u = u; }
    const files = await this.cell(Math.floor(x / CELL), Math.floor(y / CELL)).ready;
    if(this.u !== u && this.u.epsg !== u.epsg) return false;
    if(!files.some(f => f.step === 1)){ this.on = false; layers = layers.filter(l => !l.mask); return false; }
    this.on = true; if(!this.clips.length) this.open();
    for(const c of this.clips) if(!layers.includes(c)) layers.push(c); layers.sort((a, b) => a.d - b.d || !!b.mask - !!a.mask);
    this.focus(x, y); return true;
  },
  shut(c){ c.tex?.dispose(); worker.postMessage({drop: c.id}); },
  drop(){ this.on = false; this.clips.forEach(this.shut); layers = layers.filter(l => !l.mask); this.clips = []; this.state.clear(); this.kept.clear(); this.waiting.splice(0).forEach(f => f()); },
  open(){                                        // the two sliding windows: 1 m, and 4 m around it
    for(const [d, off, reach] of [[1, 0, this.reach], [4, 2, MID_REACH]]){
      const have = this.clips.find(c => c.d === d), cells = Math.ceil(2 * reach / d / CLIP_STEP + 2) * CLIP_STEP, n = 2 ** Math.ceil(Math.log2(cells));
      if(have && have.n === n){ have.reach = reach; have.cells = cells; continue; }
      if(have){ this.shut(have); this.clips = this.clips.filter(c => c !== have); layers = layers.filter(l => l !== have); for(const k of this.state.keys()) if(k.startsWith(d + '|')) this.state.delete(k); }
      const c = Object.assign(makeClip(`clip${d}:${++this.turn}`, d, off, n), {reach, cells});
      if(renderer.capabilities.isWebGL2 && n <= maxTex){ c.tex = new THREE.DataTexture(new Float32Array(n * n).fill(EMPTY), n, n, THREE.RedFormat, THREE.FloatType); c.tex.needsUpdate = true; renderer.initTexture(c.tex); c.tex.image = {data: null, width: n, height: n}; }
      worker.postMessage({clip: {id: c.id, d, off, n}}); this.clips.push(c); if(this.on) layers.push(c);
    }
    this.clips.sort((a, b) => a.d - b.d); layers.sort((a, b) => a.d - b.d || !!b.mask - !!a.mask);
  },
  setReach(m){ this.reach = m; store('ridgeFine', m); if(this.on){ this.open(); this.focus(...this.at, true); remesh(); } },
  focus(x, y, now){                              // you are here (or about to be): slide the windows, ask for what's missing
    if(!this.on) return; this.at = [x, y];
    for(const c of this.clips){
      const w = c.cells, ox = Math.round((x / c.d - w / 2) / CLIP_STEP) * CLIP_STEP, oy = Math.round((y / c.d - w / 2) / CLIP_STEP) * CLIP_STEP;
      if(ox === c.ox && oy === c.oy && c.nx === w) continue;
      const fresh = clipMove(c, ox, oy, w); worker.postMessage({slide: c.id, ox, oy, w}); fresh.forEach(r => this.paint(c, r));
      for(const [k, s] of this.state) if(s.clip === c && s.box) s.box = [Math.max(s.box[0], ox), Math.max(s.box[1], oy), Math.min(s.box[2], ox + w), Math.min(s.box[3], oy + w)];
    }
    this.pump();
  },
  pump(){
    if(!this.on || this.pumping) return; this.pumping = true; const [x, y] = this.at, list = [], now = performance.now();
    for(const c of this.clips){
      const R = c.reach;
      for(let ix = Math.floor((x - R) / CELL); ix <= Math.floor((x + R) / CELL); ix++) for(let iy = Math.floor((y - R) / CELL); iy <= Math.floor((y + R) / CELL); iy++){
        const q = this.cell(ix, iy); if(!q.files){ q.ready.then(() => this.pump()); continue; }
        for(let k = 0; k < q.files.length; k++){     // newest survey first; older ones only fill what it left empty
          const f = q.files[k], v = f.levels.find(v => v.d === c.d); if(!v) continue; let open = false;
          const half = Math.abs((f.W - c.off) / c.d % 1 - .5) < .25,      // cells half a step off this window's: the worker averages them onto it
            I = half ? Math.floor((f.W - c.off) / c.d) : Math.round((f.W - c.off) / c.d), J = half ? Math.floor((f.N - c.off) / c.d) : Math.round((f.N - c.off) / c.d) - 1, sx = v.tw * c.d, sy = v.th * c.d;
          for(let a = Math.max(0, Math.floor((x - R - f.W) / sx)); a < v.cols && f.W + a * sx < x + R; a++) for(let b = Math.max(0, Math.floor((f.N - y - R) / sy)); b * v.th < v.h && f.N - b * sy > y - R; b++){
            const W = f.W + a * sx, N = f.N - b * sy, D = Math.hypot(Math.max(0, W - x, x - W - sx), Math.max(0, N - sy - y, y - N)); if(D > R) continue;
            const key = `${c.d}|${f.url}|${a}|${b}`, s = this.state.get(key), i0 = I + a * v.tw, top = J - b * v.th;
            if(s?.busy){ open = true; continue; } if(s?.bad && now - s.bad < 20000) continue;
            const box = [Math.max(i0, c.ox), Math.max(top - v.th + 1, c.oy), Math.min(i0 + v.tw, c.ox + c.nx), Math.min(top + 1, c.oy + c.ny)]; if(box[0] >= box[2] || box[1] >= box[3]) continue;
            if(s?.box && s.box[0] <= box[0] && s.box[1] <= box[1] && s.box[2] >= box[2] && s.box[3] >= box[3]) continue;
            if(k && !this.gaps(c, box, x, y)) continue;
            const job = {key, c, f, v, half, i0, top, box, n: b * v.cols + a, gaps: k > 0};
            if(this.kept.has(key)) this.put(job, this.kept.get(key)); else if(!v.len[job.n]) this.state.set(key, {clip: c, box}); else { open = true; list.push([D / c.d, job]); }
          }
          if(open) break;
        }
      }
    }
    list.sort((a, b) => a[0] - b[0]);
    for(const [, j] of list){ if(this.busy >= AT_ONCE) break; this.fetch(j); }
    this.left = list.length; this.pumping = false;
    if(!this.busy && !list.length) this.waiting.splice(0).forEach(f => f());
  },
  gaps(c, b, x, y){                              // any empty ground left in this block, inside the circle?
    for(let p = 0; p < 12; p++) for(let q = 0; q < 12; q++){ const i = b[0] + ((b[2] - b[0] - 1) * p / 11 | 0), j = b[1] + ((b[3] - b[1] - 1) * q / 11 | 0), h = c.z[(j & c.mask) * c.n + (i & c.mask)];
      if(h !== h && Math.hypot(i * c.d - x, j * c.d - y) < c.reach) return true; }
    return false;
  },
  fetch(j){
    if(!this.crew.length) for(let k = 0; k < (PHONE ? 2 : 4); k++){ const w = new Worker('js/ridge/lidar-worker.js'); w.jobs = new Map(); w.onmessage = ({data}) => { const done = w.jobs.get(data.key); w.jobs.delete(data.key); done(data); }; this.crew.push(w); }
    const w = this.crew.reduce((a, b) => b.jobs.size < a.jobs.size ? b : a), {f, v, c, key} = j;
    this.busy++; this.state.set(key, {clip: c, busy: true});
    w.jobs.set(key, ({z, err}) => {
      this.busy--;
      if(!this.clips.includes(c)) this.state.delete(key);
      else if(err){ console.warn('lidar block', err); this.state.set(key, {clip: c, bad: performance.now()}); }
      else { this.kept.set(key, z); if(this.kept.size > HOLD) this.kept.delete(this.kept.keys().next().value); this.put(j, z); }
      this.pump(); if(!this.busy) chip();
    });
    w.postMessage({key, url: f.url, off: v.off[j.n], len: v.len[j.n], w: v.tw, h: v.th, cmp: v.cmp, pred: v.pred, little: f.little, nodata: f.nodata, half: j.half});
  },
  put({key, c, v, i0, top, gaps}, z){            // into the window, the mesh worker's copy, and the graphics card
    this.kept.delete(key); this.kept.set(key, z);
    const r = clipWrite(c, i0, top, v.tw, v.th, z, gaps); this.state.set(key, {clip: c, box: r ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : [0, 0, 0, 0]}); if(!r) return;
    worker.postMessage({write: c.id, i0, top, w: v.tw, h: v.th, data: z, gaps}); this.paint(c, r);
    this.last = performance.now(); this.due = this.due || this.last; redraw();
  },
  paint(c, [i0, j0, w, h]){                      // copy a block of the window to its texture, in up to four parts where it wraps
    if(!c.tex) return;
    for(let j = j0; j < j0 + h;){ const y = j & c.mask, b = Math.min(j0 + h - j, c.n - y);
      for(let i = i0; i < i0 + w;){ const x = i & c.mask, a = Math.min(i0 + w - i, c.n - x), d = new Float32Array(a * b);
        for(let q = 0; q < b; q++) for(let p = 0, k = (y + q) * c.n + x; p < a; p++){ const v = c.z[k + p]; d[q * a + p] = v === v ? v : EMPTY; }
        const t = new THREE.DataTexture(d, a, b, THREE.RedFormat, THREE.FloatType); renderer.copyTextureToTexture(new THREE.Vector2(x, y), t, c.tex); t.dispose(); i += a; }
      j += b; }
  },
  tick(){                                        // the shapes follow the detail: rebuild the mesh once pieces have landed
    const now = performance.now(); if(!this.due || building || now - this.last < 250 && now - this.due < 900) return;
    this.due = 0; remesh();
  },
  idle(){ return !this.on || !this.busy && !this.left && !this.due; },
  settled(ms = 60000){ return this.idle() ? Promise.resolve() : new Promise(r => { this.waiting.push(r); setTimeout(r, ms); }); },
  crop(c, half){                                 // a plain layer cut from a window, for keeping
    const d = c.d, n = 2 * half / d, i0 = Math.round((this.at[0] - half) / d), j0 = Math.round((this.at[1] - half) / d), z = new Float32Array(n * n); let any = false;
    for(let r = 0; r < n; r++) for(let q = 0; q < n; q++){ const i = i0 + q, j = j0 + n - 1 - r, h = i >= c.ox && j >= c.oy && i < c.ox + c.nx && j < c.oy + c.ny ? c.z[(j & c.mask) * c.n + (i & c.mask)] : NaN; z[r * n + q] = h; any = any || h === h; }
    return any ? {L: i0 * d + c.off, B: j0 * d + c.off, d, nx: n, ny: n, z} : null;
  },
  uniforms(U){                                   // where the windows are, for the shader
    [['c1', 1], ['c4', 4]].forEach(([k, d]) => {
      const c = this.on && this.clips.find(c => c.d === d && c.tex); U[k + 'on'].value = c ? 1 : 0; if(!c) return;
      const bx = Math.floor((W0[0] - c.off) / d), by = Math.floor((W0[1] - c.off) / d);
      U[k].value = c.tex; U[k + 'f'].value.set((W0[0] - c.off) / d - bx, (W0[1] - c.off) / d - by); U[k + 'b'].value.set(bx & c.mask, by & c.mask, c.mask);
      U[k + 'w'].value.set(c.ox - bx, c.oy - by, c.ox + c.nx - bx, c.oy + c.ny - by);
    });
  }
};
setInterval(() => Lidar.tick(), 120);
