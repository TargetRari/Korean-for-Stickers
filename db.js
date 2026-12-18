// IndexedDB 封装：words / reviews / kv
let dbp;
function open(){
  return dbp||(dbp=new Promise((res,rej)=>{
    const r=indexedDB.open('kfs',1);
    r.onupgradeneeded=()=>{const d=r.result;
      d.createObjectStore('words',{keyPath:'id',autoIncrement:true});
      d.createObjectStore('reviews',{keyPath:'id',autoIncrement:true});
      d.createObjectStore('kv',{keyPath:'k'});};
    r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
  }));
}
async function tx(store,mode,fn){
  const d=await open();
  return new Promise((res,rej)=>{
    const t=d.transaction(store,mode);const s=t.objectStore(store);
    const req=fn(s);t.oncomplete=()=>res(req&&req.result);t.onerror=()=>rej(t.error);
  });
}
export const all=s=>tx(s,'readonly',o=>o.getAll());
export const put=(s,v)=>tx(s,'readwrite',o=>o.put(v));
export const del=(s,k)=>tx(s,'readwrite',o=>o.delete(k));
export const getKV=async(k,def)=>{const r=await tx('kv','readonly',o=>o.get(k));return r?r.v:def};
export const setKV=(k,v)=>put('kv',{k,v});
