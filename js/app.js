import { parseLog } from './parsers/index.js';
import { prepare, analyze } from './analyzer.js';
import { loadModel, initModels } from './embedder.js';

const $ = i => document.getElementById(i);
let ALL = [], RAW = [], INFO = '', ERR = '', MODEL = null, TOK = 0;
let LIVE_MODE = false;
let LAST_STATS = null;

const SEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|mcp__|read_|grep_|file_search|semantic_search|fetch_|copilot_(find|read|list|fetch))/i;
const L = 157.08, P = 'M10 60A50 50 0 0 1 110 60';

document.querySelectorAll('.g').forEach(d => {
  const { k, c, t } = d.dataset;
  d.innerHTML = `<div class="gt">${t}</div><svg viewBox="0 0 120 72"><path d="${P}" fill="none" stroke="#222a42" stroke-width="10"/><path id="a-${k}" d="${P}" fill="none" stroke="${c}" stroke-width="10" stroke-dasharray="0 ${L}"/><line id="n-${k}" x1="60" y1="60" x2="60" y2="20" stroke="#fff" stroke-width="2" stroke-linecap="round" transform="rotate(-90 60 60)"/><circle cx="60" cy="60" r="4" fill="#fff"/></svg><div class="gv" id="m-${k}" style="color:${c}">0 tok</div>`;
});

const K = ['w1', 'w2', 'w3', 'w4', 'keep'];

function updateGauges(o) {
  for (const k of ['w1', 'w2', 'w3', 'w4', 'comp']) {
    const val = o[k] || 0;
    const elM = $('m-' + k);
    const elA = $('a-' + k);
    const elN = $('n-' + k);
    if (elM) elM.textContent = val.toLocaleString() + ' tok';
    const f = o.total ? Math.min(1, val / o.total) : 0;
    if (elA) elA.setAttribute('stroke-dasharray', `${f * L} ${L}`);
    if (elN) elN.setAttribute('transform', `rotate(${-90 + f * 180} 60 60)`);
  }
  const sum = (o.w1 || 0) + (o.w2 || 0) + (o.w3 || 0) + (o.w4 || 0) + (o.comp || 0);
  const elTot = $('total');
  if (elTot) {
    elTot.textContent = sum.toLocaleString() + ' tok' + (o.total ? `（全体 ${o.total.toLocaleString()} tok の ${(sum / o.total * 100).toFixed(1)}%）` : '');
  }
}

function run() {
  if (LIVE_MODE && LAST_STATS) {
    renderLiveStats(LAST_STATS);
    return;
  }
  if (!MODEL) return;
  let ev = ALL;
  if ($('only') && $('only').checked) {
    const f = ev.filter(e => SEARCH.test(e.tool));
    if (f.length) ev = f;
  }
  const v = {};
  for (const k of K) {
    const s = $('s-' + k);
    if (s) {
      v[k] = +s.value;
      const vEl = $('v-' + k);
      if (vEl) vEl.textContent = v[k].toFixed(2);
    }
  }
  const o = analyze(ev, v, v.keep, MODEL);
  updateGauges(o);
  const ctype = $('ctype');
  if (ctype) {
    ctype.textContent = Object.entries(o.by || {}).filter(([, val]) => val).map(([k, val]) => `${k}: ${val} tok`).join(' / ');
  }
}

async function rebuild() {
  const my = ++TOK, id = $('model').value;
  try {
    $('st').textContent = INFO + ' ／ モデル読込中…';
    const m = await loadModel(id);
    const P = await prepare(RAW, m, (i, n) => {
      if (my === TOK) $('st').textContent = `${INFO} ／ 埋め込み計算 ${i}/${n}`;
    });
    if (my !== TOK) return;
    MODEL = m;
    ALL = P;
    $('st').textContent = `${INFO} ／ ${m.label}` + (ERR ? ` ／ ⚠ ${ERR}` : '');
    if (!LIVE_MODE) run();
  } catch (e) {
    if (my !== TOK) return;
    ERR = e.message;
    if (id === 'bigram') {
      $('st').textContent = 'エラー: ' + ERR;
      return;
    }
    $('model').value = 'bigram';
    return rebuild();
  }
}

function setLog(r, label) {
  RAW = r.events;
  INFO = `${label}${r.fmt} / ${r.events.length} イベント`;
  return rebuild();
}

async function load() {
  const f = $('file').files[0];
  if (!f) return;
  LIVE_MODE = false;
  syncLiveUI();
  try {
    ERR = '';
    await setLog(parseLog(await f.text(), $('fmt').value), '');
  } catch (e) {
    $('st').textContent = '読込失敗: ' + e.message;
  }
}

if ($('file')) $('file').onchange = load;
if ($('model')) $('model').onchange = () => { ERR = ''; if (RAW.length) rebuild(); };
if ($('fmt')) $('fmt').onchange = load;
if ($('only')) $('only').onchange = run;
for (const k of K) {
  if ($('s-' + k)) $('s-' + k).oninput = run;
}

// --- Live MCP Monitor UI Injection (Preserves existing index.html styling) ---
function injectLivePanel() {
  const stEl = $('st');
  if (!stEl || $('tc-live-bar')) return;

  const bar = document.createElement('div');
  bar.id = 'tc-live-bar';
  bar.style.cssText = 'margin:10px 0;padding:10px 14px;background:rgba(20,26,46,0.85);border:1px solid #2b3558;border-radius:8px;font-size:13px;color:#dbe4ff;';
  bar.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <button id="tc-live-toggle" type="button" style="cursor:pointer;padding:4px 10px;border-radius:999px;border:1px solid #3b4978;background:#18203c;color:#93c5fd;font-weight:600;font-size:12px;">
          ⚪ Live MCP 連動: OFF（クリックで切替）
        </button>
        <span id="tc-live-summary" style="color:#94a3b8;">MCP待機中（/tokencat 実行で自動反映）</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button id="tc-live-hist-btn" type="button" style="cursor:pointer;padding:3px 8px;border-radius:6px;border:1px solid #2b3558;background:#11172b;color:#cbd5e1;font-size:11px;">履歴表示 ▼</button>
        <button id="tc-live-reset" type="button" style="cursor:pointer;padding:3px 8px;border-radius:6px;border:1px solid #4c2330;background:#26121a;color:#fda4af;font-size:11px;">リセット</button>
      </div>
    </div>
    <div id="tc-live-history" style="display:none;margin-top:10px;max-height:220px;overflow-y:auto;border-top:1px solid #222a42;padding-top:8px;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;text-align:left;">
        <thead>
          <tr style="color:#64748b;border-bottom:1px solid #222a42;">
            <th style="padding:4px;">時刻</th>
            <th style="padding:4px;">種別</th>
            <th style="padding:4px;">クエリ / 対象</th>
            <th style="padding:4px;text-align:right;">元トークン</th>
            <th style="padding:4px;text-align:right;">削減後</th>
            <th style="padding:4px;text-align:right;">削減量</th>
          </tr>
        </thead>
        <tbody id="tc-live-tbody"></tbody>
      </table>
    </div>
  `;
  stEl.parentNode.insertBefore(bar, stEl.nextSibling);

  $('tc-live-toggle').onclick = () => {
    LIVE_MODE = !LIVE_MODE;
    syncLiveUI();
    if (LIVE_MODE && LAST_STATS) {
      renderLiveStats(LAST_STATS);
    } else if (!LIVE_MODE) {
      run();
    }
  };

  $('tc-live-hist-btn').onclick = () => {
    const h = $('tc-live-history');
    const open = h.style.display === 'none';
    h.style.display = open ? 'block' : 'none';
    $('tc-live-hist-btn').textContent = open ? '履歴非表示 ▲' : '履歴表示 ▼';
  };

  $('tc-live-reset').onclick = async () => {
    try {
      const res = await fetch('/api/mcp-stats', { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        LAST_STATS = data;
        renderLiveStats(data);
      }
    } catch (_) {}
  };
}

function syncLiveUI() {
  const btn = $('tc-live-toggle');
  if (!btn) return;
  if (LIVE_MODE) {
    btn.textContent = '🟢 Live MCP 連動: ON（実測表示中）';
    btn.style.background = '#0f2e24';
    btn.style.borderColor = '#10b981';
    btn.style.color = '#6ee7b7';
  } else {
    btn.textContent = '⚪ Live MCP 連動: OFF（ログ解析中）';
    btn.style.background = '#18203c';
    btn.style.borderColor = '#3b4978';
    btn.style.color = '#93c5fd';
  }
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function renderLiveStats(stats) {
  if (!stats) return;
  const sumEl = $('tc-live-summary');
  if (sumEl) {
    const calls = stats.calls || 0;
    const saved = stats.totalSavedTokens || 0;
    const raw = stats.totalRawTokens || 0;
    const rate = raw > 0 ? ((saved / raw) * 100).toFixed(1) : '0.0';
    sumEl.textContent = `実行 ${calls}回 ／ 累計削減 ${saved.toLocaleString()} tok (${rate}%) ／ キャッシュヒット ${stats.cacheHits || 0}回`;
  }

  const tbody = $('tc-live-tbody');
  if (tbody) {
    const rows = (stats.history || []).slice().reverse();
    tbody.innerHTML = rows.length ? rows.map(r => `
      <tr style="border-bottom:1px solid #1b2238;">
        <td style="padding:4px;color:#94a3b8;">${escapeHtml((r.timestamp || '').slice(11, 19))}</td>
        <td style="padding:4px;"><span style="padding:1px 6px;border-radius:4px;background:#1e293b;color:#38bdf8;">${escapeHtml(r.mode || 'prune')}</span></td>
        <td style="padding:4px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(r.query)}">${escapeHtml(r.query)}</td>
        <td style="padding:4px;text-align:right;color:#94a3b8;">${(r.rawTokens || 0).toLocaleString()}</td>
        <td style="padding:4px;text-align:right;color:#e2e8f0;">${(r.prunedTokens || 0).toLocaleString()}</td>
        <td style="padding:4px;text-align:right;color:#34d399;font-weight:600;">-${(r.savedTokens || 0).toLocaleString()}</td>
      </tr>
    `).join('') : '<tr><td colspan="6" style="padding:8px;text-align:center;color:#64748b;">まだ /tokencat の実行履歴がありません</td></tr>';
  }

  if (LIVE_MODE) {
    const b = stats.breakdown || {};
    updateGauges({
      w1: b.w1 || 0,
      w2: b.w2 || 0,
      w3: b.w3 || 0,
      w4: b.w4 || 0,
      comp: b.comp || 0,
      total: stats.totalRawTokens || 0
    });
    const ctype = $('ctype');
    if (ctype) {
      ctype.textContent = `Live MCP 実測内訳 — W1重複: ${(b.w1 || 0).toLocaleString()} / W2-W4枝刈り: ${((b.w2 || 0) + (b.w3 || 0) + (b.w4 || 0)).toLocaleString()} / 圧縮: ${(b.comp || 0).toLocaleString()} tok`;
    }
  }
}

function startMcpStream() {
  injectLivePanel();
  fetch('/api/mcp-stats')
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (data) {
        LAST_STATS = data;
        if ((data.calls || 0) > 0 && RAW.length === 0) {
          LIVE_MODE = true;
          syncLiveUI();
        }
        renderLiveStats(data);
      }
    })
    .catch(() => {});

  if (typeof EventSource !== 'undefined') {
    const es = new EventSource('/api/mcp-stream');
    es.onmessage = ev => {
      try {
        const data = JSON.parse(ev.data);
        const isNewEvent = LAST_STATS && (data.calls || 0) > (LAST_STATS.calls || 0);
        LAST_STATS = data;
        if (isNewEvent && !LIVE_MODE) {
          LIVE_MODE = true;
          syncLiveUI();
        }
        renderLiveStats(data);
      } catch (_) {}
    };
  }
}

const getSample = () => typeof SAMPLE_INLINE === 'string'
  ? Promise.resolve(SAMPLE_INLINE)
  : fetch('sample/claude-code-sample.jsonl').then(r => r.ok ? r.text() : Promise.reject());

initModels()
  .then(({ def, models }) => {
    $('model').innerHTML = models.map(m => `<option value="${m.id}">類似度: ${m.label}</option>`).join('');
    $('model').value = def;
    return getSample();
  })
  .then(t => setLog(parseLog(t, 'auto'), 'サンプルログ（自動読込）: '))
  .catch(() => {})
  .finally(() => startMcpStream());
