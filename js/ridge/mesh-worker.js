// Builds the eye-level mesh off the main thread, so looking around never stutters.
importScripts('ground.js');
const held = new Map();                         // layer id -> layer
onmessage = ({data: m}) => {
  if(m.layer) return held.set(m.layer.id, m.layer);
  for(const id of held.keys()) if(!m.ids.includes(id)) held.delete(id);
  const mesh = buildMesh(m, m.ids.map(id => held.get(id)).filter(Boolean));
  postMessage({job: m.job, mesh}, mesh ? [mesh.pos.buffer, mesh.nor.buffer, mesh.crest.buffer] : []);
};
