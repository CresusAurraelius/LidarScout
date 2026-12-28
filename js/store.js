// ---------- browser storage ----------
// Shared by index.html and ridgeline.html: small settings in localStorage, grids and photos in IndexedDB.
const store = (k, v) => { try { v === undefined ? v = localStorage.getItem(k) : localStorage.setItem(k, v); } catch(e){} return v; };
let dbP = null;
const idb = () => dbP || (dbP = new Promise(res => {
  setTimeout(() => res(null), 2500);            // no answer: carry on without the saved copies
  try { const r = indexedDB.open('canyon-scout', 1); r.onupgradeneeded = () => r.result.createObjectStore('areas');
    r.onsuccess = () => res(r.result); r.onerror = r.onblocked = () => res(null); }
  catch(e){ res(null); } }));
async function idbDo(mode, f, get){
  const db = await idb(); if(!db) return null;
  return new Promise(res => { setTimeout(() => res(null), 4000); try { const tx = db.transaction('areas', mode), rq = f(tx.objectStore('areas'));
    tx.oncomplete = () => res(get ? (rq.result === undefined ? null : rq.result) : true); tx.onerror = tx.onabort = () => res(null); } catch(e){ res(null); } });
}
const cacheGet = k => idbDo('readonly', s => s.get(k), true);
const cachePut = (k, v) => idbDo('readwrite', s => s.put(v, k));
const cacheDel = k => idbDo('readwrite', s => { s.delete('z:' + k); s.delete(IDBKeyRange.bound(`i:${k}|`, `i:${k}|￿`)); return s.delete('p:' + k); });
