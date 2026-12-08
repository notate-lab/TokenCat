import{parseCopilot}from'./copilot-json.js';
// v1.109+ の追記型操作ログ：kind 0=初期状態 / 1=set / 2=push / 3=delete を再生して復元
export function parseCopilotJsonl(t){
  let st={};
  for(const l of t.split('\n')){
    if(!l.trim())continue;let o;try{o=JSON.parse(l)}catch{continue}
    if(o.kind===0){st=o.v;continue}
    const k=o.k||[];let p=st;for(const x of k.slice(0,-1))p=p?.[x];
    const last=k[k.length-1];if(p==null)continue;
    if(o.kind===1){last===undefined?st=o.v:p[last]=o.v}
    else if(o.kind===2){const a=last===undefined?st:p[last];if(Array.isArray(a))a.push(...o.v)}
    else if(o.kind===3&&last!==undefined)delete p[last];
  }
  return parseCopilot(st);
}
