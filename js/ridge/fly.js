// ---------- free move: fly with W A S D and the mouse, click two spots to measure ----------
const FLY_LIFT = 30;                            // metres above ground when you drop into a new place
const FLY_SPEED = [30, 1500], FLY_SHIFT = 4;    // metres a second: slowest near the ground, fastest high up; Shift multiplies
const FLY_REST = 500;                           // ms without moving before fine detail is fetched
const MEASURE_COL = '#ffd23f';
const Fly = {
  on: false, z: null, keys: new Set(), v: new THREE.Vector3(), last: 0, moving: false, restAt: 0, pts: [], group: new THREE.Group(), dots: [],

  height(){ const g = groundAt(layers, here.x, here.y); return this.z === null ? FLY_LIFT : Math.max(opt.eye, this.z - g); },   // above the ground
  start(){
    if(!here || !layers.length) return say('Pick a spot on the map first.');
    if(inAR) leaveAR(); if(motion) endMotion(); if(tab) openSheet(''); hideCard(); Phone.stopGps(); glide = null;
    this.on = true; this.z = groundAt(layers, here.x, here.y) + opt.eye; this.keys.clear(); this.v.set(0, 0, 0); this.moving = false; this.restAt = 0; this.show(); this.steer(true);
    say('<b>Mouse</b> to look, <b>W A S D</b> to move, <b>Space</b> to go straight up, <b>Shift</b> for faster.<br>Click two spots to measure between them.<br><b>Tab</b> switches between steering and the menus.', 7000); redraw();
  },
  stop(){                                        // back down to the ground right below
    if(!this.on) return;
    this.on = false; this.steer(false); this.keys.clear(); this.pts = []; this.draw(); this.show(); say('');
    glide = {x: cam.position.x, y: cam.position.y, z: cam.position.z, t: performance.now()};
    remesh(); if(missing().length) loadGround(false); address(); redraw();
  },
  show(){ $('bFly').setAttribute('aria-pressed', this.on); document.body.classList.toggle('fly', this.on); chip(); },
  steering: false,                               // the mouse turns the view; the browser hides and holds the cursor
  steer(on){
    if(!on){ if(this.steering) document.exitPointerLock(); return; }
    document.activeElement?.blur(); canvas.requestPointerLock?.()?.catch?.(() => {});      // a refusal also arrives as pointerlockerror
  },
  key(e, down){                                  // true = used it
    if(this.on && e.code === 'Tab'){ if(down && !e.repeat) this.steer(!this.steering); return true; }
    const k = {KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', ArrowUp: 'w', ArrowDown: 's', Space: 'up', ShiftLeft: 'shift', ShiftRight: 'shift'}[e.code];
    if(!this.on || !k) return false;
    if(down) this.keys.add(k); else this.keys.delete(k);
    return true;
  },
  step(now){
    const dt = Math.min(.05, (now - this.last) / 1000); this.last = now;
    if(!here || !layers.length || !mesh || this.z === null) return;
    const K = this.keys, f = K.has('w') - K.has('s'), r = K.has('d') - K.has('a'), up = +K.has('up'), want = new THREE.Vector3();
    if(f || r || up){
      cam.getWorldDirection(look); want.copy(look).multiplyScalar(f).add(new THREE.Vector3(Math.cos(yaw), -Math.sin(yaw), 0).multiplyScalar(r)); want.z += up;
      if(want.lengthSq() < 1e-6) want.z = 1e-3;
      want.setLength(Math.min(FLY_SPEED[1], Math.max(FLY_SPEED[0], this.height() * 1.2)) * (K.has('shift') ? FLY_SHIFT : 1));
    }
    this.v.lerp(want, 1 - Math.exp(-dt * 7));
    if(!f && !r && !up && this.v.length() < .3){
      if(this.moving){ this.moving = false; this.v.set(0, 0, 0); this.restAt = now + FLY_REST; }
      if(this.restAt && now > this.restAt){ this.restAt = 0; this.rest(); }
      return;
    }
    this.moving = true;
    const x = here.x + this.v.x * dt, y = here.y + this.v.y * dt, g = groundAt(layers, x, y);
    if(g !== g){ this.v.set(0, 0, 0); return; }  // no ground loaded there yet
    this.z = Math.max(this.z + this.v.z * dt, g + opt.eye);
    const [lon, lat] = u.inv(x, y); here = {lat, lon, x, y};
    if(now - (this.asked || 0) > 150){ this.asked = now; Lidar.focus(x + this.v.x * .8, y + this.v.y * .8); }   // a little ahead of you
    if(!building && Math.hypot(x - mesh.x, y - mesh.y) > Math.max(REMESH, this.height() * .2)) remesh();
    if(!loadGround.quick && missing().some(s => s.tiles)) loadGround(false, true);
    redraw();
  },
  rest(){                                        // you stopped: tidy up, then sharpen
    if(utmFor(here.lat, here.lon).epsg !== u.epsg) return standAt(here.lat, here.lon);
    axes(here.lat, here.lon, here.x, here.y);
    if(resAt && Math.hypot(here.x - resAt[0], here.y - resAt[1]) > 1500) res = null;
    if(peaksAt && Math.hypot(here.x - peaksAt[0], here.y - peaksAt[1]) > 8000) peaks = [];
    remesh(); address(); chip();
    const where = here; Lidar.begin(u, here.x, here.y).then(ok => { if(!ok && here === where && missing().length && !loadGround.busy) loadGround(false); });
    const at = loadGround.at; if((missing().length || rough().length) && !(loadGround.busy && !loadGround.quick && at && Math.hypot(here.x - at[0], here.y - at[1]) < 250)) loadGround(false);
    else if(here && Photos.src !== 'none') Photos.follow(u, here.x, here.y);
  },

  click(sx, sy){
    const p = rayAt(sx, sy); if(!p) return say('That’s sky. Click the ground.', 2000);
    if(this.pts.length === 2) this.pts = [];
    this.pts.push({x: p.x, y: p.y}); this.draw();
  },
  draw(){                                        // the line, its two dots and the numbers; run again when ground or axes change
    this.group.children.slice().forEach(o => { this.group.remove(o); o.geometry.dispose(); lineMats.delete(o.material); o.material.dispose(); });
    this.dots.forEach(d => d.el.remove()); this.dots = [];
    const P = this.pts; $('meas').hidden = !P.length; if(!P.length || !mesh) return redraw();
    for(const p of P){
      p.z = groundAt(layers, p.x, p.y); p.cell = cellAt(layers, p.x, p.y);
      p.w = new THREE.Vector3(p.x - W0[0], p.y - W0[1], p.z - CURVE * ((p.x - mesh.x) ** 2 + (p.y - mesh.y) ** 2) + .2);
      const el = document.createElement('i'); $('marks').append(el); this.dots.push({el, v: p.w});
    }
    if(P.length === 1){ $('mDist').textContent = 'Click a second spot'; $('mElev').textContent = $('mNote').textContent = ''; return redraw(); }
    const [a, b] = P, dz = b.z - a.z, D = Math.hypot(b.x - a.x, b.y - a.y, dz), feet = m => m * FEET < 100 ? `${(m * FEET).toFixed(1)} ft` : ft(m), both = m => `${m < 1609 ? feet(m) : (m / 1609.344).toFixed(2) + ' mi'} (${m < 1000 ? m.toFixed(m < 100 ? 1 : 0) + ' m' : (m / 1000).toFixed(2) + ' km'})`;
    $('mDist').textContent = both(D);
    $('mElev').textContent = `${dz >= 0 ? '+' : '−'}${feet(Math.abs(dz))} (${Math.abs(dz).toFixed(1)} m)`;
    const cell = Math.max(a.cell, b.cell); $('mNote').textContent = cell > 1 ? `Read from ${cell} m elevation. Move closer and pause for finer.` : '1 m lidar at both ends';
    const seg = new Float32Array([...a.w.toArray(), ...b.w.toArray()]), s = new Float32Array([0, D]);
    for(const [o, n] of [[{w: 6, col: '#0b1210', op: .6}, 7], [{w: 3, col: MEASURE_COL}, 8], [{w: 3, col: MEASURE_COL, op: .8, hidden: true, dash: 1}, 9]]) this.group.add(lineMesh(seg, s, keepMat(lineMat(o)), n));
    redraw();
  },
  place(){                                       // dots follow the view
    for(const d of this.dots){ pv.copy(d.v).project(cam); d.el.style.display = pv.z < 1 ? '' : 'none'; d.el.style.transform = `translate(${((pv.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - pv.y) / 2 * innerHeight).toFixed(1)}px)`; }
  }
};
scene3.add(Fly.group);
$('bFly').onclick = e => { e.target.blur(); Fly.on ? Fly.stop() : Fly.start(); };
$('mClear').onclick = () => { Fly.pts = []; Fly.draw(); };
document.addEventListener('pointerlockchange', () => {
  Fly.steering = document.pointerLockElement === canvas; if(Fly.steering && !Fly.on) return Fly.steer(false);
  fingers.clear(); downAt = null; document.body.classList.toggle('steer', Fly.steering); chip();
});
document.addEventListener('pointerlockerror', () => { if(Fly.on) say('The browser is holding on to the cursor. Press <b>Tab</b> again in a second.', 3000); });
addEventListener('keyup', e => { if(Fly.key(e, false)) e.preventDefault(); }); addEventListener('blur', () => Fly.keys.clear());
