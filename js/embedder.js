// 埋め込みモデルの切替。モデル一覧は models.yaml（取得できなければ内蔵の既定値）。
import{parseYaml}from'./yaml-lite.js';
export const norm=v=>{let n=0;for(const x of v)n+=x*x;n=Math.sqrt(n)||1;return v.map(x=>x/n)};
export const cos=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s};
export const mean=vs=>{const m=new Float32Array(vs[0].length);for(const v of vs)for(let i=0;i<m.length;i++)m[i]+=v[i];return m};
const D=512;
const bigram=t=>{const v=new Float32Array(D);t=t.toLowerCase();for(let i=0;i<t.length-1;i++)v[((t.charCodeAt(i)*31+t.charCodeAt(i+1))>>>0)%D]++;return norm(v)};
const clamp=x=>Math.max(0,Math.min(1,x));
const FALLBACK={default:'bigram',models:[
  {id:'bigram',label:'簡易方式（文字bigram）',type:'bigram',floor:0,ceil:0.6,calibrate_w1:false},
  {id:'e5-small',label:'multilingual-e5-small',type:'transformers',repo:'Xenova/multilingual-e5-small',query_prefix:'query: ',passage_prefix:'passage: ',floor:0.7,ceil:1}]};
let MODELS={};
export async function initModels(){
  let c=FALLBACK;
  try{const r=await fetch('models.yaml');if(r.ok){const y=parseYaml(await r.text());if(Array.isArray(y.models)&&y.models.length)c=y}}catch{}
  MODELS={};
  for(const m of c.models){const f=m.floor??0,u=m.ceil??1,cal=x=>clamp((x-f)/(u-f));
    MODELS[m.id]={...m,cal,cal1:m.calibrate_w1===false?x=>x:cal,qp:m.query_prefix??'',pp:m.passage_prefix??''}}
  return{def:MODELS[c.default]?c.default:c.models[0].id,models:Object.values(MODELS)};
}
const cache={};
export async function loadModel(id){
  if(cache[id])return cache[id];
  const M=MODELS[id];if(!M)throw new Error('未定義のモデル: '+id);
  if(M.type==='bigram')return cache[id]={...M,embed:async t=>bigram(t)};
  let tf;try{tf=await import('/assets/lib/transformers.min.js')}catch{throw new Error('assets/lib/transformers.min.js がありません（ローカル版で setup.bat を実行）')}
  const{pipeline,env}=tf;
  env.allowRemoteModels=false;env.allowLocalModels=true;env.localModelPath='/assets/models/';
  env.backends.onnx.wasm.wasmPaths='/assets/lib/';env.backends.onnx.wasm.numThreads=1;
  let pipe;try{pipe=await pipeline('feature-extraction',M.repo,{dtype:M.dtype||'q8'})}catch(e){throw new Error(`モデル ${M.repo} を読めません（setup.bat ${id} を実行）: ${e.message}`)}
  return cache[id]={...M,embed:async(t,k)=>Float32Array.from((await pipe((k==='q'?M.qp:M.pp)+t,{pooling:'mean',normalize:true})).data)};
}
