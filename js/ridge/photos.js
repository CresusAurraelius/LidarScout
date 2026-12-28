// ---------- photos: nested aerial images, sharp near you and coarser far out ----------
const RINGS = PHONE ? [{half: 160, cap: 1024}, {half: 700, cap: 2048}, {half: 3200, cap: 2048}, {half: 16000, cap: 2048}]
  : [{half: 250, cap: 2048}, {half: 1200, cap: 4096}, {half: 5000, cap: 4096}, {half: 20000, cap: 2048}];
const LIST_RING = 2;                            // dates are looked up for this ring
const RING_MOVE = .35;                          // re-centre a ring once you are this share of its half width off its middle
const PHOTO_SRC = {none: 'Topo: shaded ground and contours', auto: 'Newest NAIP: sharpest, about 0.3–0.6 m', naip: 'NAIP by year: 2004 on', wb: 'Esri Wayback: 2014 on', s2: 'Sentinel-2: 10 m, every few days', usfs: 'Old USFS aerials: 1930s on (NM, AZ, AK)'};

const Photos = {
  src: 'none', list: [], pick: null, tok: 0, rings: RINGS.map(() => null), busy: 0, failed: '', lists: new Map(),
  onRing(){}, onChange(){},                      // set by the page: (i, {x, y, half, blob, label}) and ()

  frame(u, x, y, i){
    const {half, cap} = RINGS[i], L = Math.round(x) - half, B = Math.round(y) - half, W = 2 * half;
    const ll = (X, Y) => u.inv(L + X, B + Y), c = [ll(0, 0), ll(W, 0), ll(0, W), ll(W, W)];
    return {u, L, B, W, H: W, cap: Math.min(cap, maxTex), clear: true, ll, bb: [Math.min(...c.map(p => p[0])), Math.min(...c.map(p => p[1])), Math.max(...c.map(p => p[0])), Math.max(...c.map(p => p[1]))]};
  },
  async dates(u, x, y, src){                     // newest first; kept for the visit
    const F = this.frame(u, x, y, LIST_RING), key = `${src}|${Math.round(x / 1500)}|${Math.round(y / 1500)}`;
    if(this.lists.has(key)) return this.lists.get(key);
    let L = src === 'auto' ? await pcNaipList(F) : src === 'naip' ? await naipList(F) : src === 's2' ? await s2List(F, 30) : src === 'usfs' ? await usfsList(F) : await wbDates(F, await wbList(F, () => {}), () => {});
    L = L.sort((a, b) => b.date.localeCompare(a.date));
    if(L.length) this.lists.set(key, L);
    return L;
  },
  // Show a source (and date). Pictures already on screen stay until their replacement arrives.
  async show(u, x, y, src = this.src, id){
    const tok = ++this.tok, live = () => tok === this.tok;
    this.src = src; this.failed = ''; this.busy = 1; this.list = src === 'none' ? [] : this.list; this.onChange();
    if(src === 'none'){ this.pick = null; this.busy = 0; this.rings.fill(null); RINGS.forEach((_, i) => this.onRing(i, null)); return this.onChange(); }
    let L = [];
    try { L = await this.dates(u, x, y, src); } catch(e){ if(live()) this.failed = `${PHOTO_SRC[src].split(':')[0]} isn't answering right now.`; }
    if(!live()) return;
    this.list = L; this.pick = L.find(e => String(e.id) === String(id)) || L[0] || null;
    if(!L.length && !this.failed) this.failed = src === 'usfs' ? 'The Forest Service has no old photos of this spot.' : 'No photos of this spot from this source.';
    await this.fill(u, x, y, live, true);
  },
  async follow(u, x, y){                         // you moved: same source and date, new middle
    if(this.src === 'none') return;
    if(!this.rings.some((r, i) => !r || Math.max(Math.abs(x - r.x), Math.abs(y - r.y)) > RINGS[i].half * RING_MOVE)) return;
    const tok = ++this.tok, live = () => tok === this.tok, id = this.pick?.id;
    this.failed = '';
    if(this.src !== 'wb'){ let L = null; try { L = await this.dates(u, x, y, this.src); } catch(e){}
      if(!live()) return;
      if(L && L.length){ this.list = L; this.pick = L.find(e => e.id === id) || L[0]; } }
    await this.fill(u, x, y, live, false);
  },
  async fill(u, x, y, live, all){
    const order = [1, 0, 2, 3], want = this.pick, src = this.src; let bad = 0;
    const need = order.filter(i => { const r = this.rings[i]; return all || !r || Math.max(Math.abs(x - r.x), Math.abs(y - r.y)) > RINGS[i].half * RING_MOVE; });
    this.busy = need.length; this.onChange();
    await Promise.all(need.map(async i => {
      const F = this.frame(u, x, y, i), wayback = async () => { const [r] = await wbReleases(); return {src: 'wb', id: r.rel, z: wbZoom(F).z, date: r.date, label: 'Esri'}; };
      const tries = [];
      if(want && !(i === 3 && src !== 'wb' && src !== 's2')) tries.push(async () => want.src === 'wb' ? {...want, z: wbZoom(F).z} : want);
      if(!want || i === 3 || src === 'auto') tries.push(wayback);      // far ground, and a stand-in when NAIP fails
      for(const t of tries){
        try {
          const e = await t(), blob = await imgFetch(F, e, () => {});
          if(!live()) return;
          const ring = {x, y, half: RINGS[i].half, blob, label: e.label || e.date};
          this.rings[i] = ring; this.onRing(i, ring); this.busy--; return this.onChange();
        } catch(e){ console.warn('photo ring', i, e); if(!live()) return; }
      }
      bad++; this.busy--; this.onChange();
    }));
    if(live()){ this.busy = 0; if(bad && !this.failed) this.failed = `${bad} of ${need.length} photo pieces didn't load.`; this.onChange(); }
  }
};
