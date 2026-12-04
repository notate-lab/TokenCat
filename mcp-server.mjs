import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATS_FILE = path.join(__dirname, 'tokencat-mcp-stats.json');
const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'assets', '__pycache__']);
const TARGET_EXTS = new Set(['.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.java', '.md', '.json', '.yaml', '.yml', '.html', '.css']);
const ERRW = /error|exception|failed|failure|critical|fatal|crash|panic|abort|timeout|denied|rejected|エラー|失敗/i;

const queryCache = new Map();

function estTokens(t) {
  let a = 0, n = 0;
  for (const c of t) c.charCodeAt(0) < 128 ? a++ : n++;
  return Math.ceil(a / 4 + n / 1.5);
}

function bigramVec(t) {
  const v = new Float32Array(256);
  const s = t.toLowerCase();
  for (let i = 0; i < s.length - 1; i++) v[((s.charCodeAt(i) * 31 + s.charCodeAt(i + 1)) >>> 0) % 256]++;
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map(x => x / norm);
}

function cosSim(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function compressPromptText(rawText, keepRatio = 0.6) {
  const t = rawText.replace(/\x1b\[[0-9;]*m/g, '').replace(/[\t ]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return { compressed: '', rawTokens: 0, prunedTokens: 0, savedTokens: 0, type: 'empty' };

  const rawTokens = estTokens(t);
  let type = 'text';
  let compressed = t;

  if (/^\s*[\[{]/.test(t)) {
    try {
      const parsed = JSON.parse(t);
      type = 'json';
      if (Array.isArray(parsed) && parsed.length > 8) {
        const head = parsed.slice(0, 3);
        const tail = parsed.slice(-2);
        compressed = JSON.stringify([...head, { _tokencat_omitted: `${parsed.length - 5} items omitted` }, ...tail]);
      } else {
        compressed = JSON.stringify(parsed);
      }
    } catch {}
  } else if (/^(diff --git|@@|--- a\/)/m.test(t)) {
    type = 'diff';
    const L = t.split('\n');
    compressed = L.filter((l, i) => !/^ /.test(l) || /^[+-]/.test(L[i - 1] || '') || /^[+-]/.test(L[i + 1] || '')).join('\n');
  } else {
    const L = t.split('\n');
    const errRate = L.filter(l => /error|fail|pass|warn|\|\||npm |^\s*(at|File)/i.test(l)).length / (L.length || 1);
    if (L.length >= 8 && errRate > 0.25) {
      type = 'log';
      const cnt = new Map();
      const keep = new Array();
      L.forEach((l, i) => {
        if (ERRW.test(l) || i < 3 || i >= L.length - 3) {
          keep.push({ l, c: null });
          return;
        }
        const key = l.replace(/0x[0-9a-f]+|\d+/gi, '#').replace(/\s+/g, ' ').trim();
        const found = cnt.get(key);
        if (found) found.n++;
        else {
          const obj = { n: 1 };
          cnt.set(key, obj);
          keep.push({ l, c: obj });
        }
      });
      compressed = keep.map(x => x.c && x.c.n > 1 ? `${x.l} (×${x.c.n})` : x.l).join('\n');
    } else if (t.length >= 250) {
      type = 'text';
      const sents = t.split(/(?<=[。！？\n])/).map(s => s.trim()).filter(Boolean);
      if (sents.length > 3) {
        const fullVec = bigramVec(t);
        const scored = sents.map((s, idx) => ({
          s,
          idx,
          tok: estTokens(s),
          score: cosSim(bigramVec(s), fullVec) + (idx === 0 ? 0.3 : 0) + (ERRW.test(s) ? 0.25 : 0)
        }));
        scored.sort((a, b) => b.score - a.score);
        let used = 0;
        const limit = Math.max(40, Math.round(rawTokens * keepRatio));
        const selected = new Array();
        for (const item of scored) {
          if (used + item.tok > limit && selected.length >= 2) continue;
          selected.push(item);
          used += item.tok;
        }
        selected.sort((a, b) => a.idx - b.idx);
        compressed = selected.map(x => x.s).join('\n');
      }
    }
  }

  const prunedTokens = estTokens(compressed);
  const savedTokens = Math.max(0, rawTokens - prunedTokens);
  return { compressed, rawTokens, prunedTokens, savedTokens, type };
}

function walkFiles(dir, out = new Array()) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else if (TARGET_EXTS.has(path.extname(ent.name).toLowerCase())) out.push(full);
  }
  return out;
}

function recordStats(entry) {
  let st = {
    totalCalls: 0,
    cacheHits: 0,
    totalRawTokens: 0,
    totalPrunedTokens: 0,
    totalSavedTokens: 0,
    breakdown: { w1: 0, w2: 0, w3: 0, w4: 0, comp: 0 },
    history: new Array()
  };
  if (fs.existsSync(STATS_FILE)) {
    try { st = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')); } catch {}
  }
  st.totalCalls += 1;
  if (entry.cacheHit) st.cacheHits += 1;
  st.totalRawTokens += entry.rawTokens;
  st.totalPrunedTokens += entry.prunedTokens;
  st.totalSavedTokens += entry.savedTokens;
  st.breakdown.w1 += entry.w1 || 0;
  st.breakdown.w2 += entry.w2 || 0;
  st.breakdown.w3 += entry.w3 || 0;
  st.breakdown.w4 += entry.w4 || 0;
  st.breakdown.comp += entry.comp || 0;
  st.history.push({ time: new Date().toLocaleTimeString(), ...entry });
  if (st.history.length > 50) st.history = st.history.slice(-50);
  fs.writeFileSync(STATS_FILE, JSON.stringify(st, null, 2), 'utf8');
}

function searchAndPrune(query, directory) {
  const root = directory && fs.existsSync(directory) ? directory : process.cwd();
  const qVec = bigramVec(query);

  for (const [prevQ, cached] of queryCache.entries()) {
    if (cosSim(qVec, bigramVec(prevQ)) >= 0.85) {
      recordStats({
        mode: 'W1 Cache Hit',
        query: query.slice(0, 60),
        rawTokens: cached.rawTokens,
        prunedTokens: cached.prunedTokens,
        savedTokens: cached.rawTokens,
        w1: cached.rawTokens,
        cacheHit: true
      });
      return `[TokenCat W1 Cache Hit] 類似クエリ("${prevQ.slice(0, 40)}")の最適化結果を再利用:\n\n${cached.output}`;
    }
  }

  const files = walkFiles(root).slice(0, 80);
  let rawTokens = 0, w3Saved = 0, w4Saved = 0;
  const chunks = new Array();

  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const fTok = estTokens(text);
    rawTokens += fTok;
    const relPath = path.relative(root, f);
    const fScore = cosSim(qVec, bigramVec(relPath + '\n' + text.slice(0, 600)));

    if (fScore < 0.08) {
      w3Saved += fTok;
      continue;
    }
    const lines = text.split('\n');
    const kept = new Array();
    for (let i = 0; i < lines.length; i += 25) {
      const block = lines.slice(i, i + 25).join('\n');
      const bTok = estTokens(block);
      const bScore = cosSim(qVec, bigramVec(block));
      if (bScore >= 0.12 || i === 0) {
        kept.push(block);
      } else {
        w4Saved += bTok;
      }
    }
    chunks.push(`### ${relPath}\n${kept.join('\n...\n')}`);
  }

  // 関連ファイルが0件の場合：入力プロンプト自体の圧縮にフォールバック
  if (chunks.length === 0) {
    const pComp = compressPromptText(query, 0.6);
    recordStats({
      mode: `Prompt Compress (${pComp.type})`,
      query: query.slice(0, 60),
      rawTokens: pComp.rawTokens,
      prunedTokens: pComp.prunedTokens,
      savedTokens: pComp.savedTokens,
      comp: pComp.savedTokens,
      cacheHit: false
    });
    return `[TokenCat 入力プロンプト圧縮 (${pComp.type}): ${pComp.rawTokens} tok → ${pComp.prunedTokens} tok (-${pComp.savedTokens} tok削減)]\n※関連ファイルなしのため入力プロンプトを直接圧縮しました:\n\n${pComp.compressed}`;
  }

  // 入力プロンプト自体も長文ならあわせて圧縮
  const pComp = query.length >= 300 ? compressPromptText(query, 0.6) : { compressed: query, rawTokens: 0, prunedTokens: 0, savedTokens: 0 };
  const output = chunks.slice(0, 8).join('\n\n');
  const prunedTokens = estTokens(output);
  const totalRaw = rawTokens + pComp.rawTokens;
  const totalPruned = prunedTokens + pComp.prunedTokens;
  const savedTokens = Math.max(0, totalRaw - totalPruned);
  const compSaved = Math.max(0, savedTokens - w3Saved - w4Saved);

  queryCache.set(query, { rawTokens: totalRaw, prunedTokens: totalPruned, output });
  recordStats({
    mode: 'Prune & Compress',
    query: query.slice(0, 60),
    rawTokens: totalRaw,
    prunedTokens: totalPruned,
    savedTokens,
    w3: w3Saved,
    w4: w4Saved,
    comp: compSaved,
    cacheHit: false
  });

  const promptHeader = pComp.savedTokens > 0 ? `\n[圧縮済みユーザー指示 (-${pComp.savedTokens} tok)]:\n${pComp.compressed}\n` : '';
  return `[TokenCat 最適化完了: ${totalRaw} tok → ${totalPruned} tok (-${savedTokens} tok削減)]${promptHeader}\n${output}`;
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;

  if (method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'tokencat', version: '1.1.0' }
      }
    }) + '\n');
  } else if (method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id,
      result: {
        tools: new Array(
          {
            name: 'tokencat_search_and_prune',
            description: '関連ファイルがあれば枝刈り・圧縮して抽出し、関連ファイルがない場合や長文入力時は入力プロンプト自体を圧縮して返します。',
            inputSchema: {
              type: 'object',
              properties: {
                query: { type: 'string', description: '調査したい内容・質問・または圧縮したい長文プロンプト' },
                directory: { type: 'string', description: '対象ディレクトリパス（省略時はカレント）' }
              },
              required: new Array('query')
            }
          },
          {
            name: 'tokencat_compress_prompt',

            description: 'ファイル検索を行わず、長文の入力プロンプト・ログ・JSON・Diffテキストそのものを圧縮して返します。',
            inputSchema: {
              type: 'object',
              properties: {
                text: { type: 'string', description: '圧縮したいテキスト・ログ・プロンプト' },
                keepRatio: { type: 'number', description: '文章の残存率（0.1〜1.0、既定0.6）' }
              },
              required: new Array('text')
            }
          }
        )
      }
    }) + '\n');
  } else if (method === 'tools/call') {
    const args = params?.arguments || {};
    if (params?.name === 'tokencat_compress_prompt') {
      const pComp = compressPromptText(args.text || '', args.keepRatio || 0.6);
      recordStats({
        mode: `Prompt Compress (${pComp.type})`,
        query: (args.text || '').slice(0, 60),
        rawTokens: pComp.rawTokens,
        prunedTokens: pComp.prunedTokens,
        savedTokens: pComp.savedTokens,
        comp: pComp.savedTokens,
        cacheHit: false
      });
      const resText = `[TokenCat 入力プロンプト圧縮 (${pComp.type}): ${pComp.rawTokens} tok → ${pComp.prunedTokens} tok (-${pComp.savedTokens} tok削減)]\n\n${pComp.compressed}`;
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: { content: new Array({ type: 'text', text: resText }) }
      }) + '\n');
    } else {
      const resultText = searchAndPrune(args.query || '', args.directory || '');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: { content: new Array({ type: 'text', text: resultText }) }
      }) + '\n');
    }
  } else if (id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\n');
  }
});

