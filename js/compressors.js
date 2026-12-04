// Headroom方式（内容の種類ごとのルールベース圧縮）の見積り。実際の圧縮・復元はしない。
export const est=t=>{let a=0,n=0;for(const c of t)c.charCodeAt(0)<128?a++:n++;return Math.ceil(a/4+n/1.5)};
const ERRW=/error|exception|failed|failure|critical|fatal|crash|panic|abort|timeout|denied|rejected|エラー|失敗/i;
export const strip=t=>t.replace(/\x1b\[[0-9;]*m/g,'').replace(/[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n');
const idAnchors=s=>[...new Set((s.toLowerCase().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b\w*\d\w{2,}\b/g)||[]))];
export function detectType(t){
  if(/^\s*[\[{]/.test(t)){try{JSON.parse(t);return'json'}catch{}}
  if(/^(diff --git|@@ |--- a\/)/m.test(t))return'diff';
  const L=t.split('\n'),r=re=>L.filter(l=>re.test(l)).length/L.length;
  if(L.length>=5&&r(/^[^\s:][^:]*:\d+[:-]/)>0.6)return'search';
  if(L.length>=8&&r(/error|fail|pass|warn|✓|✗|npm |^\s*(at|File) /i)>0.3)return'log';
  return'text';
}
const rowsFrom=j=>Array.isArray(j)?j:Object.values(j).filter(Array.isArray).sort((a,b)=>b.length-a.length)[0]||null;
export const rowsOf=t=>{try{return rowsFrom(JSON.parse(t))}catch{return null}};
const H=s=>{let h=5381;for(const c of s)h=((h*33)^c.charCodeAt(0))>>>0;return h.toString(16)};
const kind=s=>/<[a-z!/]/i.test(s)?'HtmlChunk':/^[\w+/=-]{64,}$/.test(s)?'Base64Blob':'LongString';
// JSON配列: 重複排除→先頭30%/末尾15%(最大15件)+外れ値+まれな値+エラー語+ID一致+関連上位3件を残し、他は件数マーカーに集約
function crushArr(a,anc,rel){
  if(a.length<5||!a.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))return a;
  const MAX=15,seen=new Set(),u=[];
  a.forEach((x,i)=>{const k=JSON.stringify(x);if(!seen.has(k)){seen.add(k);u.push(i)}});
  if(u.length===a.length&&a.length<=MAX)return a;
  const keep=new Set([...u.slice(0,Math.round(MAX*.3)),...u.slice(-Math.round(MAX*.15))]);
  const kc={};a.forEach(x=>Object.keys(x).forEach(k=>kc[k]=(kc[k]||0)+1));
  const rare=Object.keys(kc).filter(k=>kc[k]<a.length*.2);
  for(const k of Object.keys(kc)){const f={};a.forEach(x=>{const v=x[k];if(typeof v==='string'&&v.length<24)f[v]=(f[v]||0)+1});
    const d=Object.keys(f);if(d.length>1&&d.length<=8)a.forEach((x,i)=>{if(f[x[k]]<a.length*.1)keep.add(i)})}
  u.forEach(i=>{const j=JSON.stringify(a[i]).toLowerCase();if(ERRW.test(j)||rare.some(k=>k in a[i])||anc.some(t=>j.includes(t)))keep.add(i)});
  if(rel)rel.map((v,i)=>[v,i]).sort((x,y)=>y[0]-x[0]).slice(0,3).forEach(([,i])=>keep.add(i));
  if(keep.size>=a.length)return a;
  const out=[...keep].sort((x,y)=>x-y).map(i=>a[i]);
  out.push({_ccr_dropped:`<<ccr:${H(JSON.stringify(a))} ${a.length-keep.size}_rows_offloaded>>`});
  return out;
}
function walk(v,anc,rel,top){  // キーは全て維持。256文字超の文字列は参照マーカーに置換
  if(Array.isArray(v))return crushArr(v,anc,v===top?rel:null).map(x=>walk(x,anc,rel,top));
  if(v&&typeof v==='object'){const o={};for(const k in v)o[k]=walk(v[k],anc,rel,top);return o}
  return typeof v==='string'&&v.length>256?`<<ccr:${H(v)} ${kind(v)}>>`:v;
}
function crushSearch(t,anc){  // ファイル別に先頭3件+エラー語/ID一致行だけ残す（最大20ファイル）
  const by=new Map(),out=[];
  for(const l of t.split('\n')){const f=l.split(/:\d+[:-]/)[0];if(!by.has(f))by.set(f,[]);by.get(f).push(l)}
  let n=0;
  for(const[f,ls]of by){if(++n>20){out.push(`… +${by.size-20} files`);break}
    const k=[...new Set(ls.filter((l,i)=>i<3||ERRW.test(l)||anc.some(a=>l.toLowerCase().includes(a))))];
    out.push(...k);if(ls.length>k.length)out.push(`  … +${ls.length-k.length} matches in ${f}`)}
  return out.join('\n');
}
function crushLog(t){  // 数値を正規化して同種行を集約（×N）。エラー行と先頭/末尾3行は全文を残す
  const L=t.split('\n'),cnt=new Map(),keep=[];
  const nk=l=>l.replace(/0x[0-9a-f]+|\d+/gi,'#').replace(/\s+/g,' ').trim();
  L.forEach((l,i)=>{if(ERRW.test(l)||i<3||i>=L.length-3){keep.push([l]);return}
    const k=nk(l),c=cnt.get(k);if(c)c.n++;else{const c2={n:1};cnt.set(k,c2);keep.push([l,c2])}});
  return keep.map(([l,c])=>c&&c.n>1?`${l} (×${c.n})`:l).join('\n');
}
const crushDiff=t=>{const L=t.split('\n');return L.filter((l,i)=>!/^ /.test(l)||/^[+-]/.test(L[i-1]||'')||/^[+-]/.test(L[i+1]||'')).join('\n')};
export function precompress(orig,t,ty,intent,rel){
  const anc=idAnchors(intent);let c=t;
  try{
    if(ty==='json'&&est(t)>=200){const j=JSON.parse(t);c=JSON.stringify(walk(j,anc,rel,rowsFrom(j)))}
    else if(ty==='search')c=crushSearch(t,anc);else if(ty==='log')c=crushLog(t);else if(ty==='diff')c=crushDiff(t);
  }catch{}
  const o=est(orig);return{csave:o?Math.max(0,1-est(c)/o):0,c};
}
