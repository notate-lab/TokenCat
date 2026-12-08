import{cos,norm,mean}from'./embedder.js';
import{est,strip,detectType,rowsOf,precompress}from'./compressors.js';
export{est};
export async function prepare(ev,m,prog=()=>{}){
  const out=[];
  for(const e of ev){
    const t=strip(e.result),ty=detectType(t),i=await m.embed(e.intent,'q');
    let rel=null;  // JSON配列は行ごとの関連度（選択中モデル）も残す行の判断に使う
    if(ty==='json'){const rs=rowsOf(t);if(rs&&rs.length>=5){rel=[];for(const r of rs.slice(0,60))rel.push(cos(await m.embed(JSON.stringify(r).slice(0,500),'p'),i))}}
    const s=[];if(ty==='text')for(const x of e.result.split(/(?<=[。.!?\n])/).filter(x=>x.trim()).slice(0,40))s.push([await m.embed(x,'p'),est(x)]);
    const pc=precompress(e.result,t,ty,e.intent,rel);  // 関連度は、実際に残る(圧縮後の)内容で判定する
    out.push({...e,ty,cs:pc.csave,tok:e.input_tokens??est(e.result),s,tt:s.reduce((a,x)=>a+x[1],0)||1,
      q:await m.embed(e.query,'q'),i,r:await m.embed((ty==='text'?e.result:pc.c).slice(0,2000),'p')});
    prog(out.length,ev.length);
  }
  return out;
}
function saved(e,keep){
  const sc=e.s.map(([v,c])=>[cos(v,e.i),c]).sort((a,b)=>b[0]-a[0]);let k=0;
  for(const[,c]of sc){if(k+c>e.tt*keep)break;k+=c}
  return Math.round(e.tok*(1-k/e.tt));
}
// 各イベントは w1→w2→w3→w4 の最初に該当した項目にのみ計上（二重計上なし）
export function analyze(P,th,keep,m){
  const S=m.cal,S1=m.cal1;
  const o={w1:0,w2:0,w3:0,w4:0,comp:0,by:{},total:P.reduce((a,e)=>a+e.tok,0)};
  const g={};for(const e of P)(g[e.tool]??=[]).push(e.r);
  const prof=Object.fromEntries(Object.entries(g).map(([k,v])=>[k,norm(mean(v))]));
  P.forEach((e,n)=>{
    const prev=P.slice(0,n);
    if(prev.some(p=>S1(cos(e.q,p.q))>=th.w1))return o.w1+=e.tok;
    const ms=prev.length?S(Math.max(...prev.map(p=>cos(e.q,p.r)))):0;
    if(1-ms<th.w2)return o.w2+=e.tok;
    if(S(cos(e.i,prof[e.tool]))<th.w3)return o.w3+=e.tok;
    if(S(cos(e.i,e.r))<th.w4)return o.w4+=e.tok;
    const x=e.ty==='text'?saved(e,keep):Math.round(e.tok*e.cs);o.comp+=x;o.by[e.ty]=(o.by[e.ty]||0)+x;
  });
  return o;
}
