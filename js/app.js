import{parseLog}from'./parsers/index.js';import{prepare,analyze}from'./analyzer.js';
const $=i=>document.getElementById(i);let ALL=[];
const SEARCH=/^(Read|Grep|Glob|WebSearch|WebFetch|mcp__|read_|grep_|file_search|semantic_search|fetch_|copilot_(find|read|list|fetch))/i;
const L=157.08,P='M10 60A50 50 0 0 1 110 60';
document.querySelectorAll('.g').forEach(d=>{const{k,c,t}=d.dataset;d.innerHTML=`<div class="gt">${t}</div><svg viewBox="0 0 120 72"><path d="${P}" fill="none" stroke="#222a42" stroke-width="10"/><path id="a-${k}" d="${P}" fill="none" stroke="${c}" stroke-width="10" stroke-dasharray="0 ${L}"/><line id="n-${k}" x1="60" y1="60" x2="60" y2="20" stroke="#fff" stroke-width="2" stroke-linecap="round" transform="rotate(-90 60 60)"/><circle cx="60" cy="60" r="4" fill="#fff"/></svg><div class="gv" id="m-${k}" style="color:${c}">0 tok</div>`});
const K=['w1','w2','w3','w4','keep'];
function run(){
  let ev=ALL;if($('only').checked){const f=ev.filter(e=>SEARCH.test(e.tool));if(f.length)ev=f}
  const th={},v={};for(const k of K){v[k]=+$('s-'+k).value;$('v-'+k).textContent=v[k].toFixed(2)}
  const o=analyze(ev,v,v.keep);
  for(const k of['w1','w2','w3','w4','comp']){$('m-'+k).textContent=o[k].toLocaleString()+' tok';const f=o.total?Math.min(1,o[k]/o.total):0;$('a-'+k).setAttribute('stroke-dasharray',`${f*L} ${L}`);$('n-'+k).setAttribute('transform',`rotate(${-90+f*180} 60 60)`)}
  const sum=o.w1+o.w2+o.w3+o.w4+o.comp;
  $('total').textContent=sum.toLocaleString()+' tok'+(o.total?`（全体 ${o.total.toLocaleString()} tok の ${(sum/o.total*100).toFixed(1)}%）`:'');
}
async function load(){
  const f=$('file').files[0];if(!f)return;
  try{const r=parseLog(await f.text(),$('fmt').value);
    ALL=prepare(r.events);$('st').textContent=`${r.fmt} / ${r.events.length} イベント`;run()}
  catch(e){$('st').textContent='読込失敗: '+e.message}
}
$('file').onchange=load;$('fmt').onchange=load;$('only').onchange=run;
for(const k of K)$('s-'+k).oninput=run;
