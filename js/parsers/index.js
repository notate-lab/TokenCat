import{parseClaudeJsonl}from'./claude-code.js';import{parseCowork}from'./cowork.js';
import{parseCopilot}from'./copilot-json.js';import{parseCopilotJsonl}from'./copilot-jsonl.js';import{parseTokenCat}from'./tokencat.js';
export function detect(t){
  try{const o=JSON.parse(t.split('\n')[0]);if(o.kind===0&&o.v)return'copilot-jsonl';if(o.message||o.type==='user'||o.type==='assistant')return'claude-code'}catch{}
  try{const o=JSON.parse(t);if(o.events)return'tokencat';if(o.requests)return'copilot-json'}catch{}
  return'claude-code';
}
// 共通イベント形式: {query, intent, tool, result, input_tokens?}
export function parseLog(text,fmt='auto'){
  const t=text.trim();if(fmt==='auto')fmt=detect(t);
  const f={'claude-code':()=>parseClaudeJsonl(t),'cowork':()=>parseCowork(t),'copilot-jsonl':()=>parseCopilotJsonl(t),
    'copilot-json':()=>parseCopilot(JSON.parse(t)),'tokencat':()=>parseTokenCat(JSON.parse(t))}[fmt];
  return{fmt,events:f()};
}
