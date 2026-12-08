// 最小YAML（トップレベルのキー: 値 と、「- key: value」のリスト）だけ読める。入れ子・複数行は非対応。
const val=v=>{v=v.trim();if(/^(".*"|'.*')$/.test(v))return v.slice(1,-1);if(v==='true')return true;if(v==='false')return false;return v!==''&&!isNaN(v)?Number(v):v};
export function parseYaml(t){
  const out={};let cur=null,list=null;
  for(const raw of t.split(/\r?\n/)){
    if(!raw.trim()||raw.trim().startsWith('#'))continue;
    const l=raw.replace(/\s+#.*$/,''),ind=l.match(/^ */)[0].length;let s=l.trim();
    if(ind===0){const m=s.match(/^([\w-]+):\s*(.*)$/);if(!m)continue;if(m[2]===''){out[m[1]]=list=[];cur=null}else{out[m[1]]=val(m[2]);list=null}continue}
    if(!list)continue;
    if(s.startsWith('- ')){cur={};list.push(cur);s=s.slice(2)}
    const m=s.match(/^([\w-]+):\s*(.*)$/);if(m&&cur)cur[m[1]]=val(m[2]);
  }
  return out;
}
