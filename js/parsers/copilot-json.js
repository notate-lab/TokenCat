// Copilot Chat の .json / Export JSON。構造は版で変わるため best-effort。
export function parseCopilot(s){
  const ev=[];
  for(const r of s.requests||[]){
    const q=r.message?.text||'';
    for(const p of r.response||[]){
      const tool=p.toolId||(p.kind==='toolInvocationSerialized'?'tool':null);if(!tool)continue;
      const inv=String(p.invocationMessage?.value??p.invocationMessage??'');
      const res=JSON.stringify(p.resultDetails??p.toolSpecificData??p.pastTenseMessage??'');
      ev.push({query:inv,intent:q+' '+inv,tool,result:res});
    }
  }
  return ev;
}
