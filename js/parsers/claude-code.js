export const txt=c=>typeof c==='string'?c:Array.isArray(c)?c.map(b=>b.text??txt(b.content)).join('\n'):'';
// Claude Code / Cowork 共通：tool_use と tool_result を対応付けて1イベントにする
export function parseClaudeJsonl(s){
  const ev=[],pend={};let q='';
  for(const l of s.split('\n')){
    if(!l.trim())continue;let o;try{o=JSON.parse(l)}catch{continue}
    const m=o.message;if(!m)continue;
    const c=Array.isArray(m.content)?m.content:[{type:'text',text:m.content}];
    for(const b of c){
      if(o.type==='user'&&b.type==='text')q=b.text;
      else if(b.type==='tool_use'){const i=JSON.stringify(b.input);pend[b.id]={query:i,intent:q+' '+i,tool:b.name}}
      else if(b.type==='tool_result'&&pend[b.tool_use_id]){const e=pend[b.tool_use_id];e.result=txt(b.content);ev.push(e)}
    }
  }
  return ev;
}
