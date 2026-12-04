import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATS_FILE = path.join(__dirname, 'tokencat-mcp-stats.json');
const MCP_SCRIPT = path.join(__dirname, 'mcp-server.mjs');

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

function registerAllTools(targetDir) {
  const projDir = targetDir && fs.existsSync(targetDir) ? path.resolve(targetDir) : process.cwd();
  const home = os.homedir();
  const registered = new Array();

  const claudeCmdDir = path.join(home, '.claude', 'commands');
  fs.mkdirSync(claudeCmdDir, { recursive: true });
  const globalCmdPath = path.join(claudeCmdDir, 'tokencat.md');
  fs.writeFileSync(globalCmdPath, CMD_MD, 'utf8');
  registered.push(`Claude Code コマンド: ${globalCmdPath}`);

  const claudeJsonPath = path.join(home, '.claude.json');
  let claudeCfg = {};
  if (fs.existsSync(claudeJsonPath)) {
    try { claudeCfg = JSON.parse(fs.readFileSync(claudeJsonPath, 'utf8')); } catch {}
  }
  claudeCfg.mcpServers = claudeCfg.mcpServers || {};
  claudeCfg.mcpServers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  fs.writeFileSync(claudeJsonPath, JSON.stringify(claudeCfg, null, 2), 'utf8');
  registered.push(`Claude Code MCP: ${claudeJsonPath}`);

  const projClaudeCmdDir = path.join(projDir, '.claude', 'commands');
  fs.mkdirSync(projClaudeCmdDir, { recursive: true });
  const projCmdPath = path.join(projClaudeCmdDir, 'tokencat.md');
  fs.writeFileSync(projCmdPath, CMD_MD, 'utf8');
  registered.push(`Claude Cowork コマンド: ${projCmdPath}`);

  const dotMcpPath = path.join(projDir, '.mcp.json');
  let dotMcp = { mcpServers: {} };
  if (fs.existsSync(dotMcpPath)) {
    try { dotMcp = JSON.parse(fs.readFileSync(dotMcpPath, 'utf8')); } catch {}
  }
  dotMcp.mcpServers = dotMcp.mcpServers || {};
  dotMcp.mcpServers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  fs.writeFileSync(dotMcpPath, JSON.stringify(dotMcp, null, 2), 'utf8');
  registered.push(`Claude Cowork MCP: ${dotMcpPath}`);

  const ghPromptDir = path.join(projDir, '.github', 'prompts');
  fs.mkdirSync(ghPromptDir, { recursive: true });
  const ghPromptPath = path.join(ghPromptDir, 'tokencat.prompt.md');
  fs.writeFileSync(ghPromptPath, CMD_MD, 'utf8');
  registered.push(`GitHub Copilot プロンプト: ${ghPromptPath}`);

  const vscodeDir = path.join(projDir, '.vscode');
  fs.mkdirSync(vscodeDir, { recursive: true });
  const vscodeMcpPath = path.join(vscodeDir, 'mcp.json');
  let vscodeMcp = { servers: {} };
  if (fs.existsSync(vscodeMcpPath)) {
    try { vscodeMcp = JSON.parse(fs.readFileSync(vscodeMcpPath, 'utf8')); } catch {}
  }
  vscodeMcp.servers = vscodeMcp.servers || {};
  vscodeMcp.servers.tokencat = { command: 'node', args: new Array(MCP_SCRIPT) };
  fs.writeFileSync(vscodeMcpPath, JSON.stringify(vscodeMcp, null, 2), 'utf8');
  registered.push(`GitHub Copilot MCP: ${vscodeMcpPath}`);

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
    req.on('data', c => body += c);
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://localhost:${PORT}`);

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
      const stats = await runSimulatedMcpTest(projectDir);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, stats }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  let filePath = path.join(__dirname, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); return res.end('Forbidden'); }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
  if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('Not Found'); }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}).listen(PORT, () => {
  console.log(`TokenCat server running at http://localhost:${PORT}/`);
});
