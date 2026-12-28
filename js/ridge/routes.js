// ---------- routes: trails and tracks laid on the ground ----------
// The graphics card decides what is hidden: the same line is drawn solid where it passes the depth test and dashed where it fails.
const ROUTE_COLOURS = ['#c3ff49', '#ff7955', '#51e7ff', '#ec92ff', '#ffd44e', '#8f9bff'];
const ROUTE_LIFT = .5, ROUTE_SEGS = 120000, ROUTE_REACH = 40000;
const Routes = {
  list: [], points: [], group: new THREE.Group(), spots: [],
  async add(file){
    const u8 = new Uint8Array(await file.arrayBuffer());
    const text = u8[0] === 0x50 && u8[1] === 0x4b ? await unzipKml(u8) : new TextDecoder().decode(u8);
    const got = readTracks(text, file.name.replace(/\.[^.]+$/, ''));
    if(!got.tracks.length && !got.points.length) throw new Error('no lines or named points in it');
    for(const t of got.tracks) this.list.push({...t, colour: ROUTE_COLOURS[this.list.length % ROUTE_COLOURS.length], on: true});
    this.points.push(...got.points); this.keep(); return got;
  },
  keep(){ cachePut('ridge:routes', {list: this.list.map(({name, colour, on, paths}) => ({name, colour, on, paths})), points: this.points}); },
  async restore(){ const v = await cacheGet('ridge:routes'); if(v){ this.list = v.list; this.points = v.points; } },
  near(lat, lon){ return this.list.some(r => r.paths.some(p => p.some(([lo, la]) => Math.abs(la - lat) < .3 && Math.abs(lo - lon) < .4))); },
  drape(Ls, u, W0, cx, cy, hidden){              // (cx, cy) = where the mesh stands, for the earth's curve
    this.group.children.slice().forEach(o => { this.group.remove(o); o.geometry.dispose(); lineMats.delete(o.material); o.material.dispose(); });
    this.spots = []; let left = ROUTE_SEGS;
    this.list.forEach((r, n) => {
      if(!r.on) return;
      const seg = [], s = []; let run = 0;
      for(const path of r.paths){
        let a = null, pa = null;
        for(const ll of path){
          const b = u.fwd(ll[0], ll[1]);
          if(a){
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]), mid = Math.min(Math.hypot(a[0] - cx, a[1] - cy), Math.hypot(b[0] - cx, b[1] - cy));
            if(mid - len > ROUTE_REACH || len > 20000){ a = b; pa = null; continue; }
            const parts = Math.max(1, Math.ceil(len / Math.min(40, Math.max(1.5, (mid - len) * .008))));
            for(let k = pa ? 1 : 0; k <= parts; k++){
              const x = a[0] + (b[0] - a[0]) * k / parts, y = a[1] + (b[1] - a[1]) * k / parts, z = groundAt(Ls, x, y), d2 = (x - cx) ** 2 + (y - cy) ** 2;
              if(z !== z){ pa = null; continue; }
              const p = [x - W0[0], y - W0[1], z + ROUTE_LIFT - CURVE * d2];
              if(pa && left-- > 0){ const q = Math.hypot(p[0] - pa[0], p[1] - pa[1]); seg.push(...pa, ...p); s.push(run, run += q); this.spots.push({p, x, y, z, n}); }
              pa = p;
            }
          }
          a = b;
        }
      }
      if(!seg.length) return;
      const S3 = new Float32Array(seg), S1 = new Float32Array(s), put = (o, order) => { const m = lineMesh(S3, S1, keepMat(lineMat(o)), order); this.group.add(m); return m; };
      put({w: 7, col: '#0b1210', op: .55}, 4); put({w: 4, col: r.colour}, 5);
      const h = put({w: 3, col: r.colour, op: .75, hidden: true, dash: 1}, 6); h.userData.dashed = true; h.visible = hidden;
    });
  }
};
scene3.add(Routes.group);
