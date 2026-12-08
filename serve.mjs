import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATS_FILE = path.join(__dirname, 'tokencat-mcp-stats.json');
const MCP_SCRIPT = path.join(__dirname, 'mcp-server.mjs');

// --- セキュリティ設定 ---
// 127.0.0.1 のみで待ち受け、Host / Origin / Sec-Fetch-Site を検査し、起動ごとのセッショントークン(Cookie)を要求する。
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = crypto.randomBytes(24).toString('hex');
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const tokenOk = t => typeof t === 'string' && t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
const deny = (res, code, msg) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: msg })); };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const CMD_MD = [
  '---',
  'description: TokenCatでコンテキスト・入力プロンプトを最適化・削減してからタスクを実行する',
  '---',
  'ユーザーの要求: $ARGUMENTS',
  '',
  '以下の手順を厳守して実行してください：',
  '1. 通常の Read / Grep / Search ツールを大量に呼ぶ前に、まず `tokencat` MCPサーバーの `tokencat_search_and_prune` にユーザーの要求を渡して実行する。',
  '2. 関連ファイルが見つからない場合や、ユーザーの入力自体が長文（エラーログ・JSON・仕様文など）の場合は、`tokencat_search_and_prune`（または `tokencat_compress_prompt`）が返した「圧縮済みプロンプト」を基に推論・回答を行う。',
  '3. 同じクエリやファイルの重複読み込み（W1）は行わない。',
  ''
].join('\n');

// プロジェクトのパス: 空欄なら現在のフォルダ。指定時は存在するディレクトリで、ホームフォルダ配下のみ許可する。
function resolveProjectDir(p) {
  if (!p) return process.cwd();
  const d = path.resolve(String(p));
  if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error(`プロジェクトのパスが見つかりません: ${d}`);
  const rel = path.relative(os.homedir(), d);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`ホームフォルダ配下のパスのみ指定できます: ${d}`);
  return d;
}

// 既存のJSONを厳密に読む。解析できない場合は例外にして、書き込まずに中止する。
function readJsonStrict(p, fallback) {
  if (!fs.existsSync(p)) return fallback;
  let v;
  try { v = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { throw new Error(`${p} をJSONとして解析できないため中止しました（何も変更していません）: ${e.message}`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${p} の形式が想定外のため中止しました（何も変更していません）`);
  return v;
}

// 初回だけ元ファイルを .tokencat.bak に退避し、一時ファイル経由で置き換える。
function writeJsonSafe(p, obj) {
  let bak = null;
  if (fs.existsSync(p)) {
    bak = p + '.tokencat.bak';
    if (fs.existsSync(bak)) bak = null;
    else fs.copyFileSync(p, bak);
  }
  const tmp = p + '.tokencat.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, p);
  return bak;
}

function registerAllTools(targetDir) {
  const projDir = resolveProjectDir(targetDir);
  const home = os.homedir();
  const registered = new Array();

  const claudeJsonPath = path.join(home, '.claude.json');
  const dotMcpPath = path.join(projDir, '.mcp.json');
  const vscodeMcpPath = path.join(projDir, '.vscode', 'mcp.json');

  // 先に3つとも読み込んで検証する（途中で失敗しても、何も書き込まれない）
  const claudeCfg = readJsonStrict(claudeJsonPath, {});
  const dotMcp = readJsonStrict(dotMcpPath, { mcpServers: {} });
  const vscodeMcp = readJsonStrict(vscodeMcpPath, { servers: {} });
  const note = bak => (bak ? `（元ファイルを退避: ${bak}）` : '');

  const claudeCmdDir = path.join(home, '.claude', 'commands');
  fs.mkdirSync(claudeCmdDir, { recursive: true });
  const globalCmdPath = path.join(claudeCmdDir, 'tokencat.md');
  fs.writeFileSync(globalCmdPath, CMD_MD, 'utf8');
  registered.push(`Claude Code コマンド: ${globalCmdPath}`);

  claudeCfg.mcpServers = claudeCfg.mcpServers || {};
  claudeCfg.mcpServers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  registered.push(`Claude Code MCP: ${claudeJsonPath}${note(writeJsonSafe(claudeJsonPath, claudeCfg))}`);

  const projClaudeCmdDir = path.join(projDir, '.claude', 'commands');
  fs.mkdirSync(projClaudeCmdDir, { recursive: true });
  const projCmdPath = path.join(projClaudeCmdDir, 'tokencat.md');
  fs.writeFileSync(projCmdPath, CMD_MD, 'utf8');
  registered.push(`Claude Cowork コマンド: ${projCmdPath}`);

  dotMcp.mcpServers = dotMcp.mcpServers || {};
  dotMcp.mcpServers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  registered.push(`Claude Cowork MCP: ${dotMcpPath}${note(writeJsonSafe(dotMcpPath, dotMcp))}`);

  const ghPromptDir = path.join(projDir, '.github', 'prompts');
  fs.mkdirSync(ghPromptDir, { recursive: true });
  const ghPromptPath = path.join(ghPromptDir, 'tokencat.prompt.md');
  fs.writeFileSync(ghPromptPath, CMD_MD, 'utf8');
  registered.push(`GitHub Copilot プロンプト: ${ghPromptPath}`);

  fs.mkdirSync(path.dirname(vscodeMcpPath), { recursive: true });
  vscodeMcp.servers = vscodeMcp.servers || {};
  vscodeMcp.servers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  registered.push(`GitHub Copilot MCP: ${vscodeMcpPath}${note(writeJsonSafe(vscodeMcpPath, vscodeMcp))}`);

  return registered;
}

function readStats() {
  if (!fs.existsSync(STATS_FILE)) {
    return {
      totalCalls: 0,
      cacheHits: 0,
      totalRawTokens: 0,
      totalPrunedTokens: 0,
      totalSavedTokens: 0,
      breakdown: { w1: 0, w2: 0, w3: 0, w4: 0, comp: 0 },
      history: new Array()
    };
  }
  try { return JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')); } catch { return null; }
}

function runSimulatedMcpTest(projectDir) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', new Array(MCP_SCRIPT), { stdio: new Array('pipe', 'pipe', 'pipe') });
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString();
      if (buf.includes('"id":2')) {
        child.kill();
        resolve(readStats());
      }
    });
    child.on('error', reject);
    const req1 = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'tokencat-test', version: '1.0' } }
    }) + '\n';
    const req2 = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'tokencat_search_and_prune', arguments: { query: 'TokenCat サーバーとモデル設定の仕組みを確認', directory: projectDir || __dirname } }
    }) + '\n';
    child.stdin.write(req1);
    setTimeout(() => child.stdin.write(req2), 100);
    setTimeout(() => { child.kill(); resolve(readStats()); }, 3000);
  });
}

const sseClients = new Set();
let lastMtime = 0;
setInterval(() => {
  if (!fs.existsSync(STATS_FILE)) return;
  const mtime = fs.statSync(STATS_FILE).mtimeMs;
  if (mtime !== lastMtime) {
    lastMtime = mtime;
    const data = JSON.stringify(readStats());
    for (const res of sseClients) res.write(`data: ${data}\n\n`);
  }
}, 500);

function readBody(req) {
  return new Promise(resolve => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

http.createServer(async (req, res) => {
  // DNSリバインディング対策: Hostが localhost / 127.0.0.1 以外なら拒否
  if (!ALLOWED_HOSTS.has(req.headers.host || '')) return deny(res, 403, 'forbidden host');
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname.startsWith('/api/')) {
    // CORSヘッダーは付けない（同一オリジンのみ）。他サイト・他ポートからの要求は拒否する
    const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
    if (origin && !ORIGINS.has(origin)) return deny(res, 403, 'forbidden origin');
    if (site && site !== 'same-origin') return deny(res, 403, 'cross-site request blocked');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const m = /(?:^|;\s*)tokencat_session=([0-9a-f]+)/.exec(req.headers.cookie || '');
    if (!tokenOk(m && m[1])) return deny(res, 401, `unauthorized: http://localhost:${PORT}/ をブラウザで開き直してください`);
  }

  if (url.pathname === '/api/mcp-stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
    res.write(`data: ${JSON.stringify(readStats())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  if (url.pathname === '/api/mcp-stats' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(readStats()));
  }
  if (url.pathname === '/api/mcp-stats' && req.method === 'DELETE') {
    if (fs.existsSync(STATS_FILE)) fs.unlinkSync(STATS_FILE);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (url.pathname === '/api/register-tools' && req.method === 'POST') {
    try {
      const { projectDir } = await readBody(req);
      const registered = registerAllTools(projectDir);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, registered }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }
  if (url.pathname === '/api/test-mcp' && req.method === 'POST') {
    try {
      const { projectDir } = await readBody(req);
      const stats = await runSimulatedMcpTest(resolveProjectDir(projectDir));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, stats }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return deny(res, 400, 'bad request'); }
  let filePath = path.resolve(__dirname, '.' + (rel === '/' ? '/index.html' : rel));
  const relPath = path.relative(__dirname, filePath);
  // フォルダ外、ドットで始まる名前（.git など）、統計ファイルは配信しない
  if (relPath.startsWith('..') || path.isAbsolute(relPath) || relPath.split(path.sep).some(p => p.startsWith('.')) || filePath === STATS_FILE) {
    res.writeHead(403); return res.end('Forbidden');
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
  if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('Not Found'); }

  const ext = path.extname(filePath).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
  if (filePath === path.join(__dirname, 'index.html')) {
    // 画面を開いたときだけ、起動ごとのセッショントークンをCookieで渡す（JSから読めない・同一サイト限定）
    headers['Set-Cookie'] = `tokencat_session=${TOKEN}; HttpOnly; SameSite=Strict; Path=/`;
    headers['Cache-Control'] = 'no-store';
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}).listen(PORT, HOST, () => {
  console.log(`TokenCat server running at http://localhost:${PORT}/  （${HOST} のみで待ち受け。ブラウザでこのURLを開いてください）`);
});
