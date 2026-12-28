// ---------- phone: motion, compass, GPS and camera ----------
// The gyro steers the view (smooth). The compass only nudges which way is north, slowly, until you drag to line it up yourself.
const LONG_FOV = 65;                            // degrees across the long side of the camera picture, until you pinch to match
const COMPASS_FAST = .6, COMPASS_SLOW = 6;      // seconds: how quickly the compass pulls, at first and once settled
// Magnetic declination (degrees east), World Magnetic Model 2025 for mid-2027: rows 15..75 N, columns 180..60 W, every 5 degrees
const DECL = [[8.6,8.9,9,8.9,8.9,9,9.1,9.3,9.4,9.4,9.2,8.9,8.5,7.9,7.1,6,4.4,2.3,-0.3,-3.2,-6.3,-9.3,-12,-14.2,-15.8],
  [8,8.5,8.8,8.9,9.1,9.3,9.6,9.9,10.1,10.1,10,9.6,9.1,8.4,7.4,6,4.2,1.8,-0.9,-3.9,-6.9,-9.8,-12.2,-14.1,-15.3],
  [7.1,7.9,8.5,8.9,9.3,9.7,10.2,10.6,10.9,11,10.9,10.5,9.9,9.1,7.8,6.2,4.1,1.6,-1.3,-4.4,-7.5,-10.2,-12.5,-14.1,-15],
  [6.1,7.2,8.1,8.9,9.6,10.2,10.8,11.4,11.8,12,11.9,11.5,10.8,9.8,8.4,6.6,4.2,1.4,-1.7,-4.9,-8,-10.7,-12.8,-14.2,-14.9],
  [5,6.4,7.6,8.7,9.8,10.7,11.5,12.2,12.7,13,12.9,12.5,11.8,10.7,9.1,7,4.4,1.3,-2,-5.4,-8.5,-11.2,-13.2,-14.5,-15],
  [3.9,5.5,7.1,8.6,9.9,11.1,12.2,13,13.6,14,13.9,13.6,12.8,11.5,9.8,7.5,4.6,1.3,-2.3,-5.9,-9.2,-11.9,-13.8,-15,-15.4],
  [2.8,4.8,6.6,8.3,10,11.4,12.7,13.7,14.5,14.9,15,14.6,13.8,12.4,10.5,7.9,4.8,1.2,-2.7,-6.5,-10,-12.8,-14.7,-15.9,-16.3],
  [1.9,4.1,6.1,8.1,10,11.7,13.2,14.4,15.3,15.9,16,15.7,14.8,13.4,11.2,8.4,4.9,0.9,-3.4,-7.5,-11.1,-14,-16.1,-17.2,-17.6],
  [1.2,3.4,5.7,7.8,9.9,11.8,13.5,15,16.1,16.8,17.1,16.8,15.9,14.3,12,8.8,4.9,0.4,-4.4,-8.9,-12.8,-15.9,-18,-19.1,-19.5],
  [0.4,2.8,5.2,7.5,9.7,11.8,13.7,15.4,16.7,17.6,18,17.8,16.9,15.2,12.6,9,4.5,-0.7,-6,-11,-15.3,-18.5,-20.6,-21.8,-22],
  [-0.5,2,4.5,7,9.4,11.6,13.7,15.5,17,18,18.6,18.5,17.6,15.8,12.8,8.6,3.3,-2.7,-8.8,-14.4,-18.9,-22.2,-24.3,-25.2,-25.3],
  [-1.7,0.9,3.5,6,8.5,10.9,13,15,16.6,17.7,18.3,18.2,17.2,15,11.5,6.5,0.2,-6.7,-13.6,-19.5,-24.1,-27.1,-28.9,-29.5,-29.2],
  [-3.9,-1.2,1.4,4,6.5,8.9,11.1,12.9,14.5,15.5,15.8,15.3,13.7,10.7,6.2,0.1,-7.2,-14.8,-21.7,-27.1,-30.9,-33.1,-34,-33.9,-33.1]];
function declination(lat, lon){
  const a = Math.min(11.999, Math.max(0, (lat - 15) / 5)), b = Math.min(23.999, Math.max(0, (lon + 180) / 5)), i = a | 0, j = b | 0, s = a - i, t = b - j;
  return (DECL[i][j] * (1 - t) + DECL[i][j + 1] * t) * (1 - s) + (DECL[i + 1][j] * (1 - t) + DECL[i + 1][j + 1] * t) * s;
}
const DEG = Math.PI / 180, wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a));
const Z_AXIS = new THREE.Vector3(0, 0, 1), X_AXIS = new THREE.Vector3(1, 0, 0), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
function deviceQuat(a, b, g, screen){            // phone angles (degrees) -> camera attitude in x east, y north, z up, as if alpha 0 faced north
  const q = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, a * DEG);
  q.multiply(qa.setFromAxisAngle(X_AXIS, b * DEG)).multiply(qa.setFromAxisAngle(new THREE.Vector3(0, 1, 0), g * DEG));
  return q.multiply(qa.setFromAxisAngle(Z_AXIS, -screen * DEG));   // the camera looks out of the phone's back, which is -z in both frames
}
const twist = q => 2 * Math.atan2(q.z, q.w);     // the turn about straight up in a rotation

const Phone = {
  on: false, camera: false, locked: false, north: 0, yaw: 0, tilt: 0, rel: null, abs: null, heard: 0, start: 0, last: 0, fov: +(store('longFov') || LONG_FOV), compass: 'none', watch: null, stream: null, fix: null, wake: null,
  onFix(){}, onState(){},

  async motion(){                                // iPhones ask; must be called from a tap
    const D = window.DeviceOrientationEvent;
    if(!D) throw new Error("This device doesn't report which way it points.");
    if(D.requestPermission && await D.requestPermission() !== 'granted') throw new Error('Motion access was turned down. Allow it in the browser settings and try again.');
    this.on = true; this.rel = this.abs = null; this.start = performance.now(); this.locked = false; this.yaw = this.tilt = 0; this.compass = 'none';
    addEventListener('deviceorientation', this.turn); addEventListener('deviceorientationabsolute', this.turn);
  },
  turn: e => Phone.read(e),
  read(e){
    if(e.beta == null || e.gamma == null) return;
    const abs = e.type === 'deviceorientationabsolute' || (e.absolute && e.webkitCompassHeading == null), ios = e.webkitCompassHeading;
    const scr = screen.orientation?.angle ?? window.orientation ?? 0, now = performance.now();
    if(abs) this.abs = deviceQuat(e.alpha || 0, e.beta, e.gamma, scr);
    else { this.rel = deviceQuat(e.alpha || 0, e.beta, e.gamma, scr); this.relAt = now; }
    let want = null;                             // the turn that brings the gyro's zero to magnetic north
    if(abs && this.rel && now - this.relAt < 500) want = twist(qb.copy(this.abs).multiply(qa.copy(this.rel).invert()));
    else if(ios != null && ios >= 0 && (e.webkitCompassAccuracy ?? 0) >= 0) want = (360 - ios - (e.alpha || 0)) * DEG;
    if(want !== null){
      const dt = Math.min(.5, (now - (this.last || now)) / 1000); this.last = now;
      if(this.compass === 'none'){ this.north = want; this.compass = 'live'; this.start = now; }
      else if(!this.locked) this.north += wrapPi(want - this.north) * (1 - Math.exp(-dt / (now - this.start < 3000 ? COMPASS_FAST : COMPASS_SLOW)));
    } else if(abs && !this.rel) this.compass = 'live';
    this.heard = now; redraw();
  },
  attitude(turn){                                // camera quaternion; turn = degrees from magnetic north to grid north
    const only = !this.rel || performance.now() - (this.relAt || 0) > 1500, q = only ? this.abs : this.rel;
    if(!q) return null;
    const yaw = (only ? 0 : this.north) - turn * DEG + this.yaw;
    return qb.setFromAxisAngle(Z_AXIS, yaw).multiply(q).multiply(qa.setFromAxisAngle(X_AXIS, this.tilt)).clone();
  },
  align(dyaw, dtilt){ this.locked = true; this.yaw += dyaw; this.tilt = Math.max(-.35, Math.min(.35, this.tilt + dtilt)); },
  recompass(){ this.locked = false; this.yaw = this.tilt = 0; this.compass = 'none'; },
  still(){ this.on = false; removeEventListener('deviceorientation', this.turn); removeEventListener('deviceorientationabsolute', this.turn); },

  async openCamera(video){
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('The camera needs an https page in a phone browser.');
    this.stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}}});
    video.srcObject = this.stream; await video.play().catch(() => {}); this.camera = true;
    try { this.wake = await navigator.wakeLock?.request('screen'); } catch(e){}
  },
  closeCamera(video){ this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; video.srcObject = null; this.camera = false; this.wake?.release?.().catch(() => {}); this.wake = null; },
  verticalFov(video){                            // so the drawn terrain lines up with a picture that covers the screen
    const w = video.videoWidth || 1080, h = video.videoHeight || 1920, s = Math.max(innerWidth / w, innerHeight / h);
    const f = Math.max(w, h) * s / 2 / Math.tan(this.fov * DEG / 2);
    return 2 * Math.atan(innerHeight / 2 / f) / DEG;
  },

  gps(){                                         // steady position: averages while you stand, follows when you walk
    if(!navigator.geolocation) throw new Error("This browser doesn't give a location.");
    this.stopGps(); this.fix = null;
    this.watch = navigator.geolocation.watchPosition(p => {
      const {latitude: lat, longitude: lon, accuracy: acc, speed} = p.coords, now = p.timestamp / 1000, k = Math.cos(lat * DEG) * 111320, F = this.fix;
      if(!isFinite(acc)) return;
      const jump = F && Math.hypot((lat - F.lat) * 111320, (lon - F.lon) * k);
      if(!F || jump > 3 * (acc + F.acc) + 10) this.fix = {lat, lon, v: acc * acc, acc, t: now};
      else {
        const v = F.v + Math.max(0, now - F.t) * (speed > .5 || jump > acc ? 4 : .15), g = v / (v + acc * acc);
        this.fix = {lat: F.lat + (lat - F.lat) * g, lon: F.lon + (lon - F.lon) * g, v: v * (1 - g), acc, t: now};
      }
      this.onFix(this.fix);
    }, e => this.onState(e.code === 1 ? 'Location is turned off for this page. Allow it and try again.' : 'Waiting for GPS. Step into the open if you can.'), {enableHighAccuracy: true, maximumAge: 0, timeout: 20000});
  },
  stopGps(){ if(this.watch !== null) navigator.geolocation.clearWatch(this.watch); this.watch = null; }
};
