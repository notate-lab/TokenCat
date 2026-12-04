import{embed,cos,norm,mean}from'./embedder.js';
export const est=t=>{let a=0,n=0;for(const c of t)c.charCodeAt(0)<128?a++:n++;return Math.ceil(a/4+n/1.5)};
export const prepare=ev=>ev.map(e=>({...e,tok:e.input_tokens??est(e.result),q:embed(e.query),i:embed(e.intent),r:embed(e.result.slice(0,2000))}));
function saved(e,keep){
  if(!e.sc){const s=e.result.split(/(?<=[。.!?\n])/).filter(x=>x.trim());e.tt=s.reduce((a,x)=>a+est(x),0)||1;e.sc=s.map(x=>[cos(embed(x),e.i),est(x)]).sort((a,b)=>b[0]-a[0])}
  let k=0;for(const[,c]of e.sc){if(k+c>e.tt*keep)break;k+=c}
  return Math.round(e.tok*(1-k/e.tt));
}
// 各イベントは w1→w2→w3→w4 の最初に該当した項目にのみ計上（二重計上なし）
export function analyze(P,th,keep){
  const o={w1:0,w2:0,w3:0,w4:0,comp:0,total:P.reduce((a,e)=>a+e.tok,0)};
  const g={};for(const e of P)(g[e.tool]??=[]).push(e.r);
  const prof=Object.fromEntries(Object.entries(g).map(([k,v])=>[k,norm(mean(v))]));
  P.forEach((e,n)=>{
    const prev=P.slice(0,n);
    if(prev.some(p=>cos(e.q,p.q)>=th.w1))return o.w1+=e.tok;
    const ms=prev.length?Math.max(...prev.map(p=>cos(e.q,p.r))):0;
    if(1-ms<th.w2)return o.w2+=e.tok;
    if(cos(e.i,prof[e.tool])<th.w3)return o.w3+=e.tok;
    if(cos(e.i,e.r)<th.w4)return o.w4+=e.tok;
    o.comp+=saved(e,keep);
  });
  return o;
}
