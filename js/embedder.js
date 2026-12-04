// 簡易埋め込み（文字bigramハッシュ）。e5-small差し替え用の境界。
const D=512;
export function norm(v){let n=0;for(const x of v)n+=x*x;n=Math.sqrt(n)||1;return v.map(x=>x/n)}
export function embed(t){const v=new Float32Array(D);t=t.toLowerCase();for(let i=0;i<t.length-1;i++){let h=(t.charCodeAt(i)*31+t.charCodeAt(i+1))>>>0;v[h%D]++}return norm(v)}
export const cos=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s};
export const mean=vs=>{const m=new Float32Array(D);for(const v of vs)for(let i=0;i<D;i++)m[i]+=v[i];return m};
