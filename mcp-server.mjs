#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATS_FILE = path.join(__dirname, 'tokencat-mcp-stats.json');

const IGNORE_DIRS = new Set([
  '.git', 'node_modules', '.next', 'dist', 'build', 'coverage',
  '__pycache__', '.venv', 'venv', '.idea', '.vscode', 'target', 'vendor'
]);

const TEXT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.java',
  '.kt', '.rb', '.php', '.cs', '.cpp', '.c', '.h', '.hpp', '.swift', '.sh',
  '.ps1', '.bat', '.json', '.yaml', '.yml', '.toml', '.md', '.txt', '.html',
  '.css', '.scss', '.sql', '.graphql', '.env.example', '.xml'
]);

const sessionCache = new Map();

function estimateTokens(text) {
  if (!text) return 0;
  let ascii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
  }
  const nonAscii = text.length - ascii;
  return Math.ceil(ascii / 4 + nonAscii * 0.9);
}

function charNgramEmbed(text, dim = 256) {
  const vec = new Float32Array(dim);
  const normText = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!normText) return vec;
  for (let i = 0; i < normText.length; i++) {
    for (let n = 2; n <= 3; n++) {
      if (i + n > normText.length) continue;
      let h = 2166136261;
      for (let j = 0; j < n; j++) {
        h ^= normText.charCodeAt(i + j);
        h = Math.imul(h, 16777619);
      }
      vec[(h >>> 0) % dim] += 1;
    }
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) vec[i] /= norm;
  return vec;
}

function cosineSim(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

function recordStats({ mode, query, rawTokens, prunedTokens, w1 = 0, w2 = 0, w3 = 0, w4 = 0, comp = 0, cacheHit = false }) {
  try {
    let data = {
      calls: 0,
      cacheHits: 0,
      totalRawTokens: 0,
      totalPrunedTokens: 0,
      totalSavedTokens: 0,
      breakdown: { w1: 0, w2: 0, w3: 0, w4: 0, comp: 0 },
      history: []
    };
    if (fs.existsSync(STATS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
      data = { ...data, ...parsed, breakdown: { ...data.breakdown, ...(parsed.breakdown || {}) } };
    }
    const saved = Math.max(0, rawTokens - prunedTokens);
    data.calls += 1;
    if (cacheHit) data.cacheHits += 1;
    data.totalRawTokens += rawTokens;
    data.totalPrunedTokens += prunedTokens;
    data.totalSavedTokens += saved;
    data.breakdown.w1 += w1;
    data.breakdown.w2 += w2;
    data.breakdown.w3 += w3;
    data.breakdown.w4 += w4;
    data.breakdown.comp += comp;
    data.history.push({
      timestamp: new Date().toISOString(),
      mode,
      query: String(query || '').slice(0, 120),
      rawTokens,
      prunedTokens,
      savedTokens: saved
    });
    if (data.history.length > 50) data.history = data.history.slice(-50);
    fs.writeFileSync(STATS_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
}

function collectFiles(rootDir, maxFiles = 300) {
  const files = [];
  function walk(dir) {
    if (files.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      if (ent.name.startsWith('.') && ent.name !== '.env.example') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!IGNORE_DIRS.has(ent.name)) walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (TEXT_EXTS.has(ext)) {
          try {
            const st = fs.statSync(full);
            if (st.size > 0 && st.size <= 300_000) files.push(full);
          } catch {}
        }
      }
    }
  }
  walk(rootDir);
  return files;
}

function chunkFile(filePath, relPath, content, linesPerChunk = 45) {
  const lines = content.split(/\r?\n/);
  const chunks = [];
  for (let i = 0; i < lines.length; i += linesPerChunk) {
    const slice = lines.slice(i, i + linesPerChunk).join('\n').trim();
    if (!slice) continue;
    chunks.push({
      file: relPath,
      startLine: i + 1,
      endLine: Math.min(lines.length, i + linesPerChunk),
      text: slice
    });
  }
  return chunks;
}

function searchAndPrune({ query, target_path = '.', max_tokens = 3500, threshold = 0.25 }) {
  const resolvedRoot = path.resolve(process.cwd(), target_path);
  const qVec = charNgramEmbed(query);

  // W1: Duplicate query check
  for (const [prevQuery, cached] of sessionCache.entries()) {
    const sim = cosineSim(qVec, cached.vec);
    if (sim >= 0.88) {
      recordStats({
        mode: 'W1-cache',
        query,
        rawTokens: cached.rawTokens,
        prunedTokens: 0,
        w1: cached.rawTokens,
        cacheHit: true
      });
      return `[TokenCat W1 Cache Hit (sim=${sim.toFixed(2)})] 類似クエリ "${prevQuery}" の結果と重複しています。新規ファイル読み込みをスキップしました。\n\n${cached.output}`;
    }
  }

  let fileList = [];
  if (fs.existsSync(resolvedRoot) && fs.statSync(resolvedRoot).isFile()) {
    fileList = [resolvedRoot];
  } else if (fs.existsSync(resolvedRoot)) {
    fileList = collectFiles(resolvedRoot);
  }

  const keywords = (query || '').toLowerCase().split(/[\s、。・,./()（）「」]+/).filter(w => w.length >= 2);
  let totalRawTokens = 0;
  const allChunks = [];

  for (const fp of fileList) {
    let content = '';
    try { content = fs.readFileSync(fp, 'utf8'); } catch { continue; }
    totalRawTokens += estimateTokens(content);
    const rel = path.relative(process.cwd(), fp) || path.basename(fp);
    for (const ch of chunkFile(fp, rel, content)) {
      const cVec = charNgramEmbed(`${ch.file}\n${ch.text}`);
      let score = cosineSim(qVec, cVec);
      const lower = (ch.file + '\n' + ch.text).toLowerCase();
      for (const kw of keywords) {
        if (lower.includes(kw)) score += 0.12;
      }
      allChunks.push({ ...ch, score });
    }
  }

  allChunks.sort((a, b) => b.score - a.score);

  const selected = [];
  let usedTokens = 0;
  let prunedByThreshold = 0;
  let prunedByBudget = 0;

  for (const ch of allChunks) {
    const t = estimateTokens(ch.text);
    if (ch.score < threshold && selected.length > 0) {
      prunedByThreshold += t;
      continue;
    }
    if (usedTokens + t > max_tokens) {
      prunedByBudget += t;
      continue;
    }
    selected.push(ch);
    usedTokens += t;
  }

  const header = `[TokenCat Pruned Context] 対象 ${fileList.length}ファイル (${totalRawTokens.toLocaleString()} tok) -> 厳選 ${selected.length}チャンク (${usedTokens.toLocaleString()} tok / 削減率 ${totalRawTokens ? (((totalRawTokens - usedTokens) / totalRawTokens) * 100).toFixed(1) : 0}%)`;
  const body = selected.map(s => `--- ${s.file}:${s.startLine}-${s.endLine} (score=${s.score.toFixed(2)}) ---\n${s.text}`).join('\n\n');
  const output = `${header}\n\n${body}`;

  sessionCache.set(query, { vec: qVec, rawTokens: totalRawTokens, output });
  recordStats({
    mode: 'search+prune',
    query,
    rawTokens: totalRawTokens,
    prunedTokens: usedTokens,
    w3: Math.floor(prunedByThreshold * 0.4),
    w4: Math.ceil(prunedByThreshold * 0.6),
    comp: prunedByBudget
  });

  return output;
}

function compressText({ text, query = '', keep_ratio = 0.5 }) {
  const rawTokens = estimateTokens(text);
  const lines = (text || '').split(/\r?\n/);
  const qVec = query ? charNgramEmbed(query) : null;

  const scored = lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return { idx, line, score: -1, tokens: 0 };
    let score = Math.min(0.5, trimmed.length / 200);
    if (/^(#|##|###|export |function |class |def |const |import |error|warn|exception)/i.test(trimmed)) score += 0.4;
    if (qVec) score += cosineSim(qVec, charNgramEmbed(trimmed));
    return { idx, line, score, tokens: estimateTokens(line) };
  });

  const targetTokens = Math.max(50, Math.floor(rawTokens * keep_ratio));
  const sorted = [...scored].filter(x => x.score >= 0).sort((a, b) => b.score - a.score);
  const keepIdx = new Set();
  let acc = 0;
  for (const item of sorted) {
    if (acc + item.tokens > targetTokens && keepIdx.size > 0) continue;
    keepIdx.add(item.idx);
    acc += item.tokens;
  }

  const compressed = scored.filter(x => keepIdx.has(x.idx)).map(x => x.line).join('\n');
  const prunedTokens = estimateTokens(compressed);

  recordStats({
    mode: 'compress',
    query: query || 'text-compression',
    rawTokens,
    prunedTokens,
    comp: Math.max(0, rawTokens - prunedTokens)
  });

  return `[TokenCat Compressed: ${rawTokens} -> ${prunedTokens} tok]\n${compressed}`;
}

const TOOLS = [
  {
    name: 'tokencat_search_and_prune',
    description: 'プロジェクト内のファイルをローカル埋め込み類似度で枝刈りし、質問に関連する本質的なコード断片だけを抽出してトークン消費を大幅に削減します。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '調査したい内容や質問文' },
        target_path: { type: 'string', description: '検索対象のディレクトリまたはファイルパス（省略時はカレントディレクトリ）' },
        max_tokens: { type: 'number', description: '返却する最大トークン数（デフォルト: 3500）' }
      },
      required: ['query']
    }
  },
  {
    name: 'tokencat_compress_text',
    description: '長大なログ・ドキュメント・検索結果を関連度順に圧縮し、重要な行だけを残してトークンを削減します。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '圧縮対象のテキスト' },
        query: { type: 'string', description: '関連度判定に使う質問・キーワード' },
        keep_ratio: { type: 'number', description: '残す割合 0.1〜1.0（デフォルト: 0.5）' }
      },
      required: ['text']
    }
  }
];

const rl = readline.createInterface({ input: process.stdin, terminal: false });

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

rl.on('line', line => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'tokencat', version: '1.0.0' }
      }
    });
  } else if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  } else if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    let text = '';
    if (name === 'tokencat_search_and_prune') {
      text = searchAndPrune(args);
    } else if (name === 'tokencat_compress_text') {
      text = compressText(args);
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } });
      return;
    }
    send({
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text }] }
    });
  } else if (id !== undefined) {
    send({ jsonrpc: '2.0', id, result: {} });
  }
});
