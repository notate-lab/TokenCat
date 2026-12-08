// 使い方: node setup-assets.mjs [id ...]   （引数なし = models.yaml の type: transformers を全て取得）
import fs from'fs';import path from'path';import{parseYaml}from'./js/yaml-lite.js';
const V=process.env.TF_VERSION||'3';
const LIB=['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm'],OPT_LIB=['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'];
const ONNX={q8:'model_quantized.onnx',fp32:'model.onnx',fp16:'model_fp16.onnx',q4:'model_q4.onnx'};
async function get(url,dst,opt){
  if(fs.existsSync(dst)&&fs.statSync(dst).size>0)return console.log('skip',dst);
  const r=await fetch(url);if(!r.ok){if(opt)return;throw new Error(`${r.status} ${url}`)}
  fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,Buffer.from(await r.arrayBuffer()));console.log('ok',dst);
}
const all=(parseYaml(fs.readFileSync('models.yaml','utf8')).models||[]).filter(m=>m.type==='transformers');
const ids=process.argv.slice(2);
for(const i of ids)if(!all.some(m=>m.id===i))console.log('models.yaml に無いid:',i);
const sel=ids.length?all.filter(m=>ids.includes(m.id)):all;
const cdn=f=>`https://cdn.jsdelivr.net/npm/@huggingface/transformers@${V}/dist/${f}`;
for(const f of LIB)await get(cdn(f),`assets/lib/${f}`);
for(const f of OPT_LIB)await get(cdn(f),`assets/lib/${f}`,true);
for(const m of sel){
  const hf=f=>`https://huggingface.co/${m.repo}/resolve/main/${f}`,dst=f=>`assets/models/${m.repo}/${f}`;
  for(const f of['config.json','tokenizer.json','tokenizer_config.json','onnx/'+ONNX[m.dtype||'q8']])await get(hf(f),dst(f));
  await get(hf('special_tokens_map.json'),dst('special_tokens_map.json'),true);
}
