import{parseLog}from'./parsers/index.js';import{prepare,analyze}from'./analyzer.js';import{loadModel,initModels}from'./embedder.js';
const $=i=>document.getElementById(i);let ALL=[],RAW=[],INFO='',ERR='',MODEL=null,TOK=0;
const SEARCH=/^(Read|Grep|Glob|WebSearch|WebFetch|mcp__|read_|grep_|file_search|semantic_search|fetch_|copilot_(find|read|list|fetch))/i;
const L=157.08,P='M10 60A50 50 0 0 1 110 60';
document.querySelectorAll('.g').forEach(d=>{const{k,c,t}=d.dataset;d.innerHTML=`<div class="gt">${t}</div><svg viewBox="0 0 120 72"><path d="${P}" fill="none" stroke="#222a42" stroke-width="10"/><path id="a-${k}" d="${P}" fill="none" stroke="${c}" stroke-width="10" stroke-dasharray="0 ${L}"/><line id="n-${k}" x1="60" y1="60" x2="60" y2="20" stroke="#fff" stroke-width="2" stroke-linecap="round" transform="rotate(-90 60 60)"/><circle cx="60" cy="60" r="4" fill="#fff"/></svg><div class="gv" id="m-${k}" style="color:${c}">0 tok</div>`});
const K=['w1','w2','w3','w4','keep'];
function run(){
  if(!MODEL)return;
  let ev=ALL;if($('only').checked){const f=ev.filter(e=>SEARCH.test(e.tool));if(f.length)ev=f}
  const th={},v={};for(const k of K){v[k]=+$('s-'+k).value;$('v-'+k).textContent=v[k].toFixed(2)}
  const o=analyze(ev,v,v.keep,MODEL);
  for(const k of['w1','w2','w3','w4','comp']){$('m-'+k).textContent=o[k].toLocaleString()+' tok';const f=o.total?Math.min(1,o[k]/o.total):0;$('a-'+k).setAttribute('stroke-dasharray',`${f*L} ${L}`);$('n-'+k).setAttribute('transform',`rotate(${-90+f*180} 60 60)`)}
  $('ctype').textContent=Object.entries(o.by).filter(([,v])=>v).map(([k,v])=>`${k}: ${v} tok`).join(' / ');
  const sum=o.w1+o.w2+o.w3+o.w4+o.comp;
  $('total').textContent=sum.toLocaleString()+' tok'+(o.total?`（全体 ${o.total.toLocaleString()} tok の ${(sum/o.total*100).toFixed(1)}%）`:'');
}
async function rebuild(){
  const my=++TOK,id=$('model').value;
  try{
    $('st').textContent=INFO+' ／ モデル読込中…';const m=await loadModel(id);
    const P=await prepare(RAW,m,(i,n)=>{if(my===TOK)$('st').textContent=`${INFO} ／ 埋め込み計算 ${i}/${n}`});
    if(my!==TOK)return;MODEL=m;ALL=P;$('st').textContent=`${INFO} ／ ${m.label}`+(ERR?` ／ ⚠ ${ERR}`:'');run();
  }catch(e){if(my!==TOK)return;ERR=e.message;if(id==='bigram'){$('st').textContent='エラー: '+ERR;return}$('model').value='bigram';return rebuild()}
}
function setLog(r,label){RAW=r.events;INFO=`${label}${r.fmt} / ${r.events.length} イベント`;return rebuild()}
async function load(){
  const f=$('file').files[0];if(!f)return;
  try{ERR='';await setLog(parseLog(await f.text(),$('fmt').value),'')}catch(e){$('st').textContent='読込失敗: '+e.message}
}
$('file').onchange=load;$('model').onchange=()=>{ERR='';if(RAW.length)rebuild()};$('fmt').onchange=load;$('only').onchange=run;
for(const k of K)$('s-'+k).oninput=run;
const getSample=()=>typeof SAMPLE_INLINE==='string'?Promise.resolve(SAMPLE_INLINE):fetch('sample/claude-code-sample.jsonl').then(r=>r.ok?r.text():Promise.reject());
initModels().then(({def,models})=>{$('model').innerHTML=models.map(m=>`<option value="${m.id}">類似度: ${m.label}</option>`).join('');$('model').value=def;return getSample()})
  .then(t=>setLog(parseLog(t,'auto'),'サンプルログ（自動読込）: ')).catch(()=>{});
