(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const root = $('compression-detail-content');
  if (!root) return;

  const estimate = text => {
    let ascii = 0, wide = 0;
    for (const ch of text) ch.charCodeAt(0) < 128 ? ascii++ : wide++;
    return Math.ceil(ascii / 4 + wide / 1.5);
  };
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const typeOf = text => {
    if (/^\s*[\[{]/.test(text)) { try { JSON.parse(text); return 'JSON'; } catch {} }
    if (/^(diff --git|@@|--- a\/)/m.test(text)) return 'Diff';
    const lines = text.split('\n');
    const ratio = re => lines.filter(line => re.test(line)).length / Math.max(1, lines.length);
    if (lines.length >= 5 && ratio(/^[^\s:][^:]*:\d+[:-]/) > .6) return '検索結果';
    if (lines.length >= 8 && ratio(/error|fail|pass|warn|\|\||npm |^\s*(at|File)/i) > .3) return 'ログ';
    return '文章';
  };
  const compact = (text, type, keep) => {
    const lines = text.split('\n');
    if (type === 'ログ') {
      const out = lines.filter((line, i) => /error|exception|failed|failure|critical|fatal|crash|panic|abort|timeout|denied|rejected|エラー|失敗/i.test(line) || i < 3 || i >= lines.length - 3);
      return out.join('\n');
    }
    if (type === 'Diff') {
      return lines.filter((line, i) => !/^ /.test(line) || /^[+-]/.test(lines[i-1] || '') || /^[+-]/.test(lines[i+1] || '')).join('\n');
    }
    if (type === 'JSON') {
      try {
        const minified = JSON.stringify(JSON.parse(text));
        return minified.length < text.length ? minified : text;
      } catch { return text; }
    }
    if (type === '検索結果') {
      const seen = new Set();
      return lines.filter(line => {
        const key = line.trim();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).join('\n');
    }
    if (text.length < 250) return text;
    const sentences = text.split(/(?<=[。！？\n])/).map(s => s.trim()).filter(Boolean);
    if (sentences.length <= 3) return text;
    const target = Math.max(40, Math.round(estimate(text) * keep));
    let used = 0;
    const selected = [];
    for (const sentence of sentences.map((s, i) => ({s, i, tokens: estimate(s), priority: (i === 0 ? .3 : 0) + (/error|exception|failed|failure|エラー|失敗/i.test(s) ? .25 : 0)}))
      .sort((a,b) => b.priority - a.priority || a.i - b.i)) {
      if (used + sentence.tokens > target && selected.length >= 2) continue;
      selected.push(sentence); used += sentence.tokens;
    }
    return selected.sort((a,b) => a.i-b.i).map(x => x.s).join('\n');
  };

  function parseClaude(text) {
    const events = [], pending = {};
    let latestUser = '';
    const getText = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(x => x.text ?? getText(x.content)).join('\n') : '';
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let obj; try { obj = JSON.parse(line); } catch { continue; }
      const msg = obj.message; if (!msg) continue;
      const blocks = Array.isArray(msg.content) ? msg.content : [{type:'text',text:msg.content}];
      for (const block of blocks) {
        if (obj.type === 'user' && block.type === 'text') latestUser = block.text || '';
        else if (block.type === 'tool_use') {
          const input = JSON.stringify(block.input ?? {});
          pending[block.id] = {tool:block.name || 'tool', query:input, intent:latestUser + ' ' + input};
        } else if (block.type === 'tool_result' && pending[block.tool_use_id]) {
          const item = pending[block.tool_use_id];
          events.push({...item, result:getText(block.content)});
          delete pending[block.tool_use_id];
        }
      }
    }
    return events;
  }
  function parseCopilot(obj) {
    const events = [];
    for (const request of obj.requests || []) {
      const query = request.message?.text || '';
      for (const part of request.response || []) {
        const tool = part.toolId || (part.kind === 'toolInvocationSerialized' ? 'tool' : null);
        if (!tool) continue;
        events.push({tool, query:String(part.invocationMessage?.value ?? part.invocationMessage ?? ''), intent:query, result:JSON.stringify(part.resultDetails ?? part.toolSpecificData ?? part.pastTenseMessage ?? '')});
      }
    }
    return events;
  }
  function parseCopilotJsonl(text) {
    let state = {};
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let op; try { op = JSON.parse(line); } catch { continue; }
      if (op.kind === 0) { state = op.v; continue; }
      const keys = op.k || []; let parent = state;
      for (const key of keys.slice(0,-1)) parent = parent?.[key];
      const last = keys[keys.length-1]; if (parent == null) continue;
      if (op.kind === 1) last === undefined ? state = op.v : parent[last] = op.v;
      else if (op.kind === 2) { const arr = last === undefined ? state : parent[last]; if (Array.isArray(arr)) arr.push(...op.v); }
      else if (op.kind === 3 && last !== undefined) delete parent[last];
    }
    return parseCopilot(state);
  }
  function parse(text, fmt) {
    if (fmt === 'auto') {
      try {
        const first = JSON.parse(text.split(/\r?\n/)[0]);
        if (first.kind === 0 && first.v) fmt = 'copilot-jsonl';
        else if (first.message || first.type === 'user' || first.type === 'assistant') fmt = 'claude-code';
        else {
          const all = JSON.parse(text);
          fmt = all.requests ? 'copilot-json' : 'claude-code';
        }
      } catch { try { fmt = JSON.parse(text).requests ? 'copilot-json' : 'claude-code'; } catch { fmt = 'claude-code'; } }
    }
    if (fmt === 'copilot-json') return parseCopilot(JSON.parse(text));
    if (fmt === 'copilot-jsonl') return parseCopilotJsonl(text);
    return parseClaude(text);
  }

  function render(events, keep) {
    const groups = new Map();
    let totalRaw = 0, totalAfter = 0;
    const samples = [];
    for (const event of events) {
      const raw = String(event.result || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/[\t ]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
      if (!raw) continue;
      const type = typeOf(raw);
      const after = compact(raw, type, keep);
      const beforeTokens = estimate(raw), afterTokens = estimate(after);
      const saved = Math.max(0, beforeTokens - afterTokens);
      const item = groups.get(type) || {count:0, blocks:0, raw:0, after:0, saved:0};
      item.count++; item.blocks += raw.split(/\n/).length; item.raw += beforeTokens; item.after += afterTokens; item.saved += saved;
      groups.set(type,item); totalRaw += beforeTokens; totalAfter += afterTokens;
      if (saved > 0 && samples.length < 8) samples.push({type, tool:event.tool, saved, preview:after.slice(0,240)});
    }
    const totalSaved = Math.max(0,totalRaw-totalAfter);
    const percent = totalRaw ? totalSaved/totalRaw*100 : 0;
    const rows = [...groups.entries()].sort((a,b)=>b[1].saved-a[1].saved);
    if (!events.length || !totalRaw) {
      root.innerHTML = '<span class="muted">圧縮対象となるツール結果がありません。別のログ形式を選択するか、ログを読み込んでください。</span>';
      return;
    }
    root.innerHTML = `
      <div class="headline">ログ内ツール結果の圧縮見積り</div>
      <div class="summary">推定削減量 <strong>${totalSaved.toLocaleString()} tok</strong>　/　元データ ${totalRaw.toLocaleString()} tok の <strong>${percent.toFixed(1)}%</strong><br><span class="muted">圧縮後 ${totalAfter.toLocaleString()} tok ・ 対象イベント ${events.length.toLocaleString()} 件</span></div>
      <div class="bar"><i style="width:${Math.min(100,percent)}%"></i></div>
      <table><thead><tr><th>内容の種類</th><th>イベント数</th><th>元 tok</th><th>圧縮後 tok</th><th>削減 tok</th><th>削減率</th></tr></thead>
      <tbody>${rows.map(([name,v])=>`<tr><td>${escapeHtml(name)}</td><td>${v.count}</td><td>${v.raw.toLocaleString()}</td><td>${v.after.toLocaleString()}</td><td><b>${v.saved.toLocaleString()}</b></td><td>${v.raw?(v.saved/v.raw*100).toFixed(1):'0.0'}%</td></tr>`).join('')}</tbody></table>
      <div class="samples"><b>削減候補のサンプル</b>${samples.length?samples.map(s=>`<div><span class="tag">${escapeHtml(s.type)}</span>${escapeHtml(s.tool)}　−${s.saved} tok<br>${escapeHtml(s.preview)}</div>`).join(''):'<div class="muted">現在のKeep Ratioと圧縮ルールでは削減候補がありません。</div>'}</div>
      <small class="muted">※これはログ中のツール結果に対するブラウザ内の推定値です。実際のMCP実行時のシステムプロンプト・環境情報・エージェント一覧・スキル一覧・ツール定義の圧縮実績ではありません。</small>`;
  }

  let currentText = '';
  function refresh() {
    if (!currentText) return;
    const fmt = $('fmt')?.value || 'auto';
    const keep = Number($('s-keep')?.value || .6);
    try { render(parse(currentText, fmt), keep); }
    catch (err) { root.textContent = '詳細分析に失敗しました: ' + err.message; }
  }
  $('file')?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    currentText = await file.text();
    refresh();
  });
  $('fmt')?.addEventListener('change', refresh);
  $('s-keep')?.addEventListener('input', refresh);
  root.innerHTML = '<span class="muted">ログを読み込むと、種類別の元トークン数・圧縮後トークン数・削減量を表示します。</span>';
})();