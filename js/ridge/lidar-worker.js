// ---------- one block of a USGS lidar file: fetch, unpack ----------
// Blocks are LZW, deflate or plain, 32-bit floats, with TIFF predictor 1, 2 or 3. No page access.
const TRIES = 3;
function unLzw(src, size){                       // TIFF flavour: codes from the high bit down, widening one code early
  const out = new Uint8Array(size), pre = new Uint16Array(4097), len = new Uint16Array(4097), end = new Uint8Array(4097), first = new Uint8Array(4097);
  for(let i = 0; i < 256; i++){ len[i] = 1; end[i] = first[i] = i; }
  let bits = 0, have = 0, p = 0, o = 0, wide = 9, next = 258, old = -1;
  while(o < size){
    while(have < wide){ if(p >= src.length) return out; bits = (bits << 8 | src[p++]) & 0xffffff; have += 8; }
    const code = bits >> have - wide & (1 << wide) - 1; have -= wide;
    if(code === 257) break;
    if(code === 256){ wide = 9; next = 258; old = -1; continue; }
    if(old < 0){ out[o++] = code; old = code; continue; }
    let c = code; const n = code < next ? len[code] : len[old] + 1, f = code < next ? first[code] : first[old];
    let q = o + n - 1; if(code >= next){ if(q < size) out[q] = f; q--; c = old; }
    for(; q >= o; q--){ if(q < size) out[q] = end[c]; c = pre[c]; }
    if(next < 4096){ pre[next] = old; len[next] = len[old] + 1; first[next] = first[old]; end[next] = f; next++; }
    if(next >= (1 << wide) - 1 && wide < 12) wide++;
    o += n; old = code;
  }
  return out;
}
function toHeights(raw, w, h, pred, little, nodata){
  const z = new Float32Array(w * h), dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), t = new DataView(new ArrayBuffer(4));
  for(let r = 0; r < h; r++){
    const at = r * w * 4;
    if(pred === 3){                              // bytes split into planes, high byte first, each the difference from the one before
      for(let i = 1; i < w * 4; i++) raw[at + i] += raw[at + i - 1];
      for(let i = 0; i < w; i++){ t.setUint32(0, (raw[at + i] << 24 | raw[at + w + i] << 16 | raw[at + 2 * w + i] << 8 | raw[at + 3 * w + i]) >>> 0); z[r * w + i] = t.getFloat32(0); }
    } else if(pred === 2){ let s = 0; for(let i = 0; i < w; i++){ s = s + dv.getUint32(at + i * 4, little) >>> 0; t.setUint32(0, s); z[r * w + i] = t.getFloat32(0); } }
    else for(let i = 0; i < w; i++) z[r * w + i] = dv.getFloat32(at + i * 4, little);
  }
  for(let i = 0; i < z.length; i++) if(!(z[i] > -500 && z[i] < 9000) || z[i] === nodata) z[i] = NaN;
  return z;
}
function halfStep(z, w, h){                      // each cell becomes the average of itself and its neighbours west and north
  const out = new Float32Array(z.length);
  for(let r = 0; r < h; r++) for(let i = 0; i < w; i++){
    const a = z[r * w + i]; let s = 0, n = 0;
    for(const k of [r * w + i, r * w + Math.max(0, i - 1), Math.max(0, r - 1) * w + i, Math.max(0, r - 1) * w + Math.max(0, i - 1)]) if(z[k] === z[k]){ s += z[k]; n++; }
    out[r * w + i] = a === a ? s / n : NaN;
  }
  return out;
}
async function block({url, off, len, w, h, cmp, pred, little, nodata, half}){
  let err;
  for(let k = 0; k < TRIES; k++){
    try {
      const r = await fetch(url, {headers: {Range: `bytes=${off}-${off + len - 1}`}}); if(r.status !== 206) throw new Error('storage answered ' + r.status);
      let b = new Uint8Array(await r.arrayBuffer()); const size = w * h * 4;
      if(cmp === 5) b = unLzw(b, size);
      else if(cmp === 8 || cmp === 32946) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      else if(cmp !== 1) throw new Error('unknown packing ' + cmp);
      if(b.length < size) throw new Error('short block');
      const z = toHeights(b, w, h, pred, little, nodata); return half ? halfStep(z, w, h) : z;
    } catch(e){ err = e; await new Promise(res => setTimeout(res, 400 * 2 ** k)); }
  }
  throw err;
}
if(typeof document === 'undefined') onmessage = ({data}) => block(data).then(z => postMessage({key: data.key, z}, [z.buffer]), e => postMessage({key: data.key, err: String(e.message || e)}));
