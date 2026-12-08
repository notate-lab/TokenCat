export const parseTokenCat=s=>(s.events||[]).map(e=>({query:e.query||'',intent:e.intent||e.query||'',tool:e.tool||'?',result:e.result||'',input_tokens:e.input_tokens}));
