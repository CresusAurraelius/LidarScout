// Builds the eye-level mesh off the main thread, so looking around never stutters.
importScripts('ground.js');
const held = new Map();                         // layer id -> layer
onmessage = ({data: m}) => {
  if(m.layer) return held.set(m.layer.id, m.layer);
  if(m.drop) return held.delete(m.drop);
  if(m.clip) return held.set(m.clip.id, makeClip(m.clip.id, m.clip.d, m.clip.off, m.clip.n));
  if(m.slide) return void clipMove(held.get(m.slide), m.ox, m.oy, m.w);
  if(m.write) return void clipWrite(held.get(m.write), m.i0, m.top, m.w, m.h, m.data, m.gaps);
  for(const [id, l] of held) if(!l.mask && !m.ids.includes(id)) held.delete(id);
  const mesh = buildMesh(m, m.ids.map(id => held.get(id)).filter(Boolean));
  postMessage({job: m.job, mesh}, mesh ? [mesh.pos.buffer, mesh.nor.buffer, mesh.crest.buffer] : []);
};
