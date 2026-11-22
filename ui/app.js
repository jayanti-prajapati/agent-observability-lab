// Agent Flow UI: vanilla JS, no build step, no external requests (works offline on stage).
(() => {
  'use strict';

  // ---------------------------------------------------------------- helpers
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c.nodeType ? c : document.createTextNode(String(c)));
    return node;
  };
  const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);
  const fmtUsd = (v) => `$${v.toFixed(v < 0.01 ? 4 : 3)}`;
  const fmtPct = (v) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
  const fmtInt = (v) => Math.round(v).toLocaleString('en-US');
  const api = async (path, body) => {
    const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  let toastTimer;
  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  };

  // ---------------------------------------------------------------- Grafana links
  let grafanaUrl = 'http://localhost:3000';
  const explore = (datasource, query) => {
    const q = { refId: 'A', datasource: { type: datasource, uid: datasource } };
    if (datasource === 'tempo') Object.assign(q, { queryType: 'traceql', query, limit: 20, tableType: 'traces' });
    else Object.assign(q, { expr: query, queryType: 'range' });
    const panes = { a: { datasource, queries: [q], range: { from: 'now-1h', to: 'now' } } };
    return `${grafanaUrl}/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
  };
  const traceLink = (traceId) => explore('tempo', traceId);
  const logsLink = (traceId) => explore('loki', `{service_name=~".+"} | trace_id="${traceId}"`);

  // ---------------------------------------------------------------- static content
  const SAMPLES = [
    'Where is my order #1042?',
    'Can I get a refund 20 days after delivery?',
    'How long does standard shipping take?',
    'Do you ship to the UAE and who pays customs duties?',
    'Does the warranty cover water damage?',
  ];

  const INCIDENTS = [
    {
      key: 'loop', state: 'loop', tag: 'INCIDENT 1', title: 'Stuck agent',
      desc: 'order-tool answers HTTP 200 "please try again". The obedient model retries until the step limit.',
      look: 'Steps/run and p95 latency jump. HTTP errors stay at 0.',
      query: '{ span.gen_ai.operation.name = "chat" } | count() > 6',
    },
    {
      key: 'fix-loop', state: 'fixLoop', fix: true, tag: 'THE FIX', title: 'Structured tool errors',
      desc: 'The tool returns 503 {"retryable": false} instead. The agent stops after one call.',
      look: 'Tool errors become visible; steps drop back to normal.',
      query: '{ span.gen_ai.operation.name = "execute_tool" && status = error }',
    },
    {
      key: 'cost', state: 'cost', tag: 'INCIDENT 2', title: 'Expensive release',
      desc: 'Prompt v12 + retrieval top_k 40, shipped "to improve answer quality".',
      look: 'Cost per run and tokens jump. Split by prompt version to find the release.',
      query: '{ span.agent.run.total_tokens > 5000 }',
    },
    {
      key: 'index', state: 'index', tag: 'INCIDENT 3', title: 'Wrong but green',
      desc: 'Index v7 was re-embedded with a different embedding model. Retrieval finds nothing.',
      look: 'Empty retrieval and thumbs-down rise. Errors stay at 0.',
      query: '{ span.app.retrieval.result_count = 0 }',
    },
  ];

  // ---------------------------------------------------------------- state
  let state = null;
  let busy = false;

  // ---------------------------------------------------------------- top bar & control room
  function renderChips(s) {
    const c = s.config;
    const tool = s.incidents.toolMode;
    const chips = [
      { k: 'prompt', v: c.promptVersion, bad: c.promptVersion !== 'v11' },
      { k: 'top_k', v: c.topK, bad: c.topK !== 5 },
      { k: 'index', v: c.indexVersion, bad: c.indexVersion !== 'v6' },
      { k: 'tool', v: tool === 'none' ? 'healthy' : tool, bad: tool !== 'none' },
      { k: 'max_steps', v: c.maxSteps },
    ];
    $('config-chips').replaceChildren(...chips.map((x) => el('span', { class: `chip${x.bad ? ' bad' : ''}` }, `${x.k} `, el('b', { text: String(x.v) }))));
  }

  function renderLlm(s) {
    for (const btn of document.querySelectorAll('[data-llm]')) btn.setAttribute('aria-pressed', String(btn.dataset.llm === s.config.llm));
    const real = s.llm.real;
    $('real-label').textContent = real.label;
    $('real-dot').classList.toggle('down', !real.reachable);
    const realBtn = document.querySelector('[data-llm="real"]');
    realBtn.title = real.reachable ? `${real.model}: reachable` : `Not reachable: ${real.error || 'start Ollama'}`;
    $('title-llm').textContent = s.config.llm === 'real' ? 'LLM · real model' : 'LLM · mock';
    if (!busy) $('sub-llm').textContent = s.llm.active.model;
  }

  function renderIncidents(s) {
    const list = INCIDENTS.map((inc) => {
      const on = Boolean(s.incidents[inc.state]);
      const input = el('input', {
        type: 'checkbox', checked: on, 'aria-label': `${inc.title}: ${on ? 'on' : 'off'}`,
        onchange: async (e) => {
          e.target.disabled = true;
          try {
            await api('/admin/incident', { name: inc.key, on: e.target.checked });
            toast(`${inc.title}: ${e.target.checked ? 'ON' : 'off'}`);
          } catch (err) {
            toast(String(err.message));
          }
          refresh();
        },
      });
      return el('div', { class: `incident${on ? ' on' : ''}${inc.fix ? ' fix' : ''}` },
        el('h4', {}, el('span', { class: 'tag', text: inc.tag }), inc.title),
        el('label', { class: 'switch' }, input, el('span', { class: 'slider', 'aria-hidden': 'true' })),
        el('p', { text: inc.desc }),
        el('div', { class: 'look' }, '→ ', inc.look, ' ', el('a', { href: explore('tempo', inc.query), target: '_blank', rel: 'noopener', text: 'Find traces ↗' })),
      );
    });
    $('incidents').replaceChildren(...list);
  }

  function signal(k, v, h, level, extra = '') {
    return el('div', { class: `signal ${level} ${extra}` }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }), el('div', { class: 'h', text: h }));
  }
  const lvl = (v, warn, bad) => (v >= bad ? 'bad' : v >= warn ? 'warn' : 'good');

  function renderSignals(s) {
    const st = s.stats;
    const real = s.config.llm === 'real';
    const none = st.runs === 0;
    const tiles = [
      signal('Runs / min', none ? '–' : st.runsPerMin.toFixed(1), 'traffic', ''),
      signal('p95 latency', none ? '–' : fmtMs(st.p95LatencyMs), 'whole agent run', none ? '' : lvl(st.p95LatencyMs, real ? 20000 : 5000, real ? 45000 : 10000)),
      signal('HTTP errors', none ? '–' : fmtPct(st.httpErrorRate), 'what classic monitoring sees', none ? '' : lvl(st.httpErrorRate, 0.01, 0.05), 'classic'),
      signal('Tool errors', none ? '–' : fmtPct(st.toolErrorRate), 'visible failures only', none ? '' : lvl(st.toolErrorRate, 0.05, 0.2)),
      signal('Steps / run p95', none ? '–' : String(st.p95Steps), `avg ${st.avgSteps.toFixed(1)} LLM calls`, none ? '' : lvl(st.p95Steps, 4, 6)),
      signal('Cost / run', none ? '–' : fmtUsd(st.costPerRun), `${fmtInt(st.avgInputTokens)} input tokens avg`, none ? '' : lvl(st.costPerRun, 0.0015, 0.003)),
      signal('Empty retrieval', none ? '–' : fmtPct(st.emptyRetrievalRate), 'correctness proxy', none ? '' : lvl(st.emptyRetrievalRate, 0.05, 0.2)),
      signal('Thumbs-down', fmtPct(st.thumbsDownRate), 'user feedback', lvl(st.thumbsDownRate, 0.15, 0.3)),
    ];
    $('signals').replaceChildren(...tiles);
    $('signals-runs').textContent = `${st.runs} runs`;
  }

  const RPS_OPTIONS = [0.5, 1, 2, 3];
  function renderTraffic(s) {
    const t = s.traffic;
    $('traffic-on').checked = t.on;
    $('rps').replaceChildren(
      ...RPS_OPTIONS.map((r) =>
        el('button', {
          type: 'button', class: 'seg-btn', 'aria-pressed': String(t.rps === r),
          onclick: async () => { await api('/admin/traffic', { on: t.on, rps: r }); refresh(); },
          text: `${r}/s`,
        }),
      ),
    );
    $('traffic-info').textContent = t.on ? `on · sent ${t.sent} · in flight ${t.inflight}${t.skipped ? ` · skipped ${t.skipped}` : ''}` : `off · sent ${t.sent}`;
  }

  function renderRecent(s) {
    const items = s.stats.recentRuns.map((r) => {
      const kind = r.outcome === 'error' ? 'error' : r.outcome === 'max_steps' || r.outcome === 'malformed_tool_call' ? 'max_steps' : r.retrievalHits === 0 ? 'empty' : '';
      return el('li', {},
        el('a', { href: traceLink(r.traceId), target: '_blank', rel: 'noopener', title: `${r.question}\ntrace ${r.traceId}` },
          el('span', { class: `o ${kind}` }),
          el('span', { class: 'q', text: `${r.source === 'traffic' ? '· ' : ''}${r.question}` }),
          el('span', { class: 'm', text: `${r.steps}st ${fmtMs(r.durationMs)} ${fmtUsd(r.costUsd)}` }),
        ),
      );
    });
    $('recent').replaceChildren(...(items.length ? items : [el('li', { class: 'muted small', text: 'No runs yet' })]));
  }

  function renderLinks() {
    $('link-dashboard').href = `${grafanaUrl}/d/agentops-golden-signals?orgId=1&from=now-15m&to=now&refresh=10s`;
    $('link-traces').href = explore('tempo', '{ span.gen_ai.operation.name = "invoke_agent" }');
    $('link-logs').href = explore('loki', '{service_name="support-agent"}');
  }

  async function refresh() {
    try {
      state = await api('/ui/state');
      grafanaUrl = state.grafanaUrl || grafanaUrl;
      renderChips(state);
      renderLlm(state);
      renderIncidents(state);
      renderSignals(state);
      renderTraffic(state);
      renderRecent(state);
      renderLinks();
    } catch (err) {
      $('config-chips').replaceChildren(el('span', { class: 'chip bad', text: 'agent unreachable' }));
    }
  }

  // ---------------------------------------------------------------- diagram
  const NODES = ['user', 'agent', 'db', 'llm', 'tool', 'otel'];
  const EDGES = ['user', 'db', 'llm', 'tool', 'otel'];
  const node = (n, cls) => { const g = $(`node-${n}`); g.classList.remove('busy', 'ok', 'warn', 'err'); if (cls) g.classList.add(cls); };
  const edge = (n, cls) => { const p = $(`edge-${n}`); p.classList.remove('active', 'warn', 'err'); if (cls) p.classList.add(cls); };
  const sub = (id, text) => { $(id).textContent = text; };
  function resetDiagram() {
    NODES.forEach((n) => node(n));
    EDGES.forEach((e) => edge(e));
  }

  // ---------------------------------------------------------------- timeline
  let rows = [];
  let runStart = 0;
  let running = false;
  let raf = 0;

  function addRow(kind, label, startT) {
    const bar = el('div', { class: 'bar running' });
    const val = el('div', { class: 'tval', text: '…' });
    const detail = el('div', { class: 'tdetail', hidden: true });
    const row = el('div', { class: `trow k-${kind}`, role: 'button', tabindex: '0' },
      el('div', { class: 'tlabel' }, label),
      el('div', { class: 'track' }, bar),
      val,
      detail,
    );
    const toggle = () => { detail.hidden = !detail.hidden || !detail.childNodes.length; };
    row.addEventListener('click', toggle);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    $('timeline').append(row);
    row.scrollIntoView({ block: 'nearest' });
    const r = { row, bar, val, detail, start: startT, end: null };
    rows.push(r);
    return r;
  }

  function finishRow(r, endT, text, cls, detailNodes) {
    r.end = endT;
    r.bar.classList.remove('running');
    r.val.textContent = text;
    if (cls) r.val.classList.add(cls);
    if (detailNodes?.length) r.detail.replaceChildren(...detailNodes);
    layoutRows();
  }

  function layoutRows() {
    const now = running ? performance.now() - runStart : 0;
    const total = Math.max(1000, now, ...rows.map((r) => r.end ?? now));
    for (const r of rows) {
      const end = r.end ?? now;
      r.bar.style.left = `${(r.start / total) * 100}%`;
      r.bar.style.width = `${(Math.max(end - r.start, 0) / total) * 100}%`;
    }
  }
  function tick() {
    layoutRows();
    if (running) {
      $('run-elapsed').textContent = fmtMs(performance.now() - runStart);
      raf = requestAnimationFrame(tick);
    }
  }

  // ---------------------------------------------------------------- run handling
  let current = null; // rows by key

  function startRun(ev) {
    rows = [];
    current = { llm: {}, tool: [] };
    runStart = performance.now() - ev.t;
    running = true;
    $('timeline').replaceChildren();
    resetDiagram();
    const c = ev.config;
    node('user', 'ok'); edge('user', 'active'); node('agent', 'busy');
    sub('sub-user', 'asked a question');
    sub('sub-agent', `prompt ${c.promptVersion} · max ${c.maxSteps}`);
    sub('sub-agent2', `trace ${ev.traceId.slice(0, 12)}…`);
    sub('sub-db', `index ${c.indexVersion} · top_k ${c.topK}`);
    sub('sub-llm', c.model);
    sub('sub-tool', 'lookup_order');
    sub('sub-otel', 'every step is a span');
    $('run-meta').replaceChildren(
      el('span', { class: 'live', text: '● live' }),
      el('span', { class: 'step-count', id: 'step-count', text: `step 0 / ${c.maxSteps}` }),
      el('span', { class: 'muted', id: 'run-elapsed', text: '0 ms' }),
    );
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
    return c;
  }

  function onEvent(ev, ctx) {
    switch (ev.type) {
      case 'run_start':
        ctx.config = startRun(ev);
        ctx.traceId = ev.traceId;
        break;
      case 'retrieval_start':
        node('db', 'busy'); edge('db', 'active'); edge('user');
        current.retrieval = addRow('retrieval', [`retrieval `, el('span', { class: 'n', text: `index ${ev.indexVersion} · k=${ev.topK}` })], ev.t);
        break;
      case 'retrieval_end': {
        const empty = ev.hits === 0;
        node('db', empty ? 'warn' : 'ok'); edge('db');
        sub('sub-db', `${ev.hits} docs · ${fmtMs(ev.durationMs)}`);
        const docs = ev.docs.length
          ? [el('div', { text: 'Top documents (score):' }), el('ul', {}, ev.docs.map((d) => el('li', { text: `${d.title} (${d.score})` })))]
          : [el('div', { text: 'No documents above the similarity threshold. The model will answer with no context.' })];
        finishRow(current.retrieval, ev.t, empty ? '0 docs ⚠' : `${ev.hits} docs · ${fmtMs(ev.durationMs)}`, empty ? 'bad' : '', docs);
        break;
      }
      case 'llm_start':
        node('llm', 'busy'); edge('llm', 'active'); node('tool'); edge('tool');
        $('step-count').textContent = `step ${ev.step} / ${ctx.config.maxSteps}`;
        sub('sub-agent', `step ${ev.step} of ${ctx.config.maxSteps}`);
        current.llm[ev.step] = addRow('chat', [`chat #${ev.step} `, el('span', { class: 'n', text: ev.model })], ev.t);
        break;
      case 'llm_end': {
        node('llm', 'ok'); edge('llm');
        sub('sub-llm', `${fmtInt(ev.inputTokens)} → ${fmtInt(ev.outputTokens)} tokens`);
        const decision = ev.decision === 'tool_call'
          ? `decided to call ${ev.toolCalls.map((t) => `${t.name}(${t.args ?? ''})`).join(', ')}`
          : 'decided to answer';
        finishRow(current.llm[ev.step], ev.t, `${fmtInt(ev.inputTokens)}→${fmtInt(ev.outputTokens)} tok · ${fmtMs(ev.durationMs)}`,
          ev.inputTokens > 4000 ? 'warn' : '',
          [el('div', { text: `Model ${decision}. finish_reason: ${ev.finishReason}` })]);
        break;
      }
      case 'tool_start':
        node('tool', 'busy'); edge('tool', 'active');
        sub('sub-tool', `${ev.name}(${ev.args})`);
        current.tool.push(addRow('tool', [`execute_tool `, el('span', { class: 'n', text: ev.name })], ev.t));
        break;
      case 'tool_end': {
        const retry = /try again/i.test(ev.preview || '');
        const cls = !ev.ok ? 'bad' : retry ? 'warn' : '';
        node('tool', !ev.ok ? 'err' : retry ? 'warn' : 'ok'); edge('tool');
        sub('sub-tool', `HTTP ${ev.status || 'ERR'}${retry ? ' · "please try again"' : ''}`);
        const r = current.tool[current.tool.length - 1];
        if (!ev.ok) r.row.classList.add('err');
        finishRow(r, ev.t, `HTTP ${ev.status || 'ERR'}${retry ? ' · try again' : ''} · ${fmtMs(ev.durationMs)}`, cls,
          [el('div', { text: retry ? 'HTTP 200, so no error is recorded anywhere. But the body tells the model to retry:' : 'Tool response:' }), el('pre', { text: ev.preview })]);
        break;
      }
      case 'malformed_tool_call': {
        const row = current.llm[ev.step];
        if (row) {
          row.val.textContent = 'tool call written as text ⚠';
          row.val.className = 'tval bad';
          row.detail.replaceChildren(el('div', { text: 'The model meant to call a tool but wrote it as plain text. No exception, HTTP 200:' }), el('pre', { text: ev.preview }));
        }
        node('llm', 'err');
        break;
      }
      case 'run_end':
        ctx.result = ev;
        break;
      case 'error':
        ctx.error = ev.message;
        break;
    }
  }

  function finishRunUi(ctx, agentMsg) {
    running = false;
    cancelAnimationFrame(raf);
    layoutRows();
    edge('user'); edge('db'); edge('llm'); edge('tool');
    const r = ctx.result;
    if (!r) {
      node('agent', 'err');
      sub('sub-agent', 'failed');
      agentMsg.className = 'msg-agent warn';
      agentMsg.replaceChildren(el('div', { text: `The agent failed: ${ctx.error || 'unknown error'}` }));
      $('run-meta').replaceChildren(el('span', { class: 'badge bad', text: 'failed' }));
      return;
    }
    const gaveUp = r.outcome === 'max_steps';
    const malformed = r.outcome === 'malformed_tool_call';
    const ungrounded = !r.grounded;
    node('agent', gaveUp || malformed || ungrounded ? 'warn' : 'ok');
    sub('sub-agent', gaveUp ? 'gave up: max steps' : malformed ? 'malformed tool call' : 'answered');
    edge('otel', 'active');
    node('otel', 'ok');
    sub('sub-otel', `trace ${r.traceId.slice(0, 8)}… exported`);
    setTimeout(() => edge('otel'), 1500);

    $('run-meta').replaceChildren(
      el('span', { class: `badge ${gaveUp || malformed ? 'warn' : 'ok'}`, text: gaveUp ? 'max steps' : malformed ? 'malformed tool call' : 'done' }),
      el('span', { class: 'step-count', text: `${r.steps} step${r.steps === 1 ? '' : 's'}` }),
      el('span', { class: 'muted', text: fmtMs(r.durationMs) }),
      el('a', { href: traceLink(r.traceId), target: '_blank', rel: 'noopener', text: 'Open trace ↗' }),
    );
    $('timeline').append(
      el('div', { class: 'run-summary' },
        el('span', {}, 'Total ', el('b', { text: fmtMs(r.durationMs) })),
        el('span', {}, el('b', { text: String(r.steps) }), ' LLM calls'),
        el('span', {}, el('b', { text: String(r.toolCalls) }), ' tool calls'),
        el('span', {}, el('b', { text: fmtInt(r.inputTokens + r.outputTokens) }), ' tokens'),
        el('span', {}, el('b', { text: fmtUsd(r.costUsd) })),
        el('span', { class: 'muted' }, `prompt ${r.promptVersion} · index ${r.indexVersion}`),
        el('span', { class: 'muted', title: 'The collector waits 10 s to see the whole trace before its tail-sampling decision' }, 'Trace appears in Grafana in ~15 s (tail sampling)'),
      ),
    );

    // Chat answer card
    agentMsg.className = `msg-agent${gaveUp || malformed || ungrounded ? ' warn' : ''}`;
    const badges = [];
    if (gaveUp) badges.push(el('span', { class: 'badge warn', text: 'gave up after max steps' }));
    if (malformed) badges.push(el('span', { class: 'badge bad', text: 'malformed tool call (schema error)' }));
    badges.push(el('span', { class: `badge ${ungrounded ? 'bad' : 'ok'}`, text: ungrounded ? (r.retrievalHits === 0 && !r.toolCalls ? 'not grounded: 0 docs' : 'not grounded: no real tool data') : 'grounded' }));
    const up = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Thumbs up', 'aria-pressed': 'false', text: '👍' });
    const down = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Thumbs down', 'aria-pressed': 'false', text: '👎' });
    const vote = async (v, btn, other) => {
      if (btn.getAttribute('aria-pressed') === 'true') return;
      btn.setAttribute('aria-pressed', 'true');
      other.disabled = true;
      await api('/feedback', { vote: v, trace_id: r.traceId }).catch(() => undefined);
      toast(v === 'up' ? 'Thanks! Recorded as agent.feedback{vote="up"}' : 'Recorded as agent.feedback{vote="down"}');
      refresh();
    };
    up.addEventListener('click', () => vote('up', up, down));
    down.addEventListener('click', () => vote('down', down, up));
    agentMsg.replaceChildren(
      el('div', { text: r.answer || '(empty answer)' }),
      el('div', { class: 'msg-meta' },
        ...badges,
        el('span', { text: `⏱ ${fmtMs(r.durationMs)}` }),
        el('span', { text: `${r.steps} steps` }),
        el('span', { text: `${fmtInt(r.inputTokens + r.outputTokens)} tok` }),
        el('span', { text: fmtUsd(r.costUsd) }),
      ),
      el('div', { class: 'msg-actions' }, up, down,
        el('a', { href: logsLink(r.traceId), target: '_blank', rel: 'noopener', text: 'Logs ↗' }),
        el('a', { href: traceLink(r.traceId), target: '_blank', rel: 'noopener', text: 'Open trace ↗' }),
      ),
    );
  }

  async function ask(question) {
    if (busy || !question.trim()) return;
    busy = true;
    $('send').disabled = true;
    document.querySelector('.empty-chat')?.remove();
    const messages = $('messages');
    messages.append(el('div', { class: 'msg-user', text: question }));
    const agentMsg = el('div', { class: 'msg-agent thinking', text: 'Thinking…' });
    messages.append(agentMsg);
    messages.scrollTop = messages.scrollHeight;

    const ctx = {};
    try {
      const res = await fetch('/ask/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, conversation_id: `ui-${sessionId}` }),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of chunk.split('\n')) {
            if (line.startsWith('data: ')) {
              try { onEvent(JSON.parse(line.slice(6)), ctx); } catch (e) { console.error(e); }
            }
          }
        }
      }
    } catch (err) {
      ctx.error = err.message;
    }
    finishRunUi(ctx, agentMsg);
    messages.scrollTop = messages.scrollHeight;
    busy = false;
    $('send').disabled = false;
    refresh();
  }

  // ---------------------------------------------------------------- wiring
  const sessionId = Math.random().toString(36).slice(2, 8);

  $('samples').replaceChildren(...SAMPLES.map((q) => el('button', { type: 'button', class: 'sample', text: q, onclick: () => ask(q) })));
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('question').value;
    $('question').value = '';
    ask(q);
  });
  $('question').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('composer').requestSubmit();
    }
  });
  for (const btn of document.querySelectorAll('[data-llm]')) {
    btn.addEventListener('click', async () => {
      const mode = btn.dataset.llm;
      if (mode === 'real' && state && !state.llm.real.reachable) {
        toast(`Real model not reachable (${state.llm.real.error || 'is Ollama running?'})`);
        return;
      }
      await api('/admin/llm', { mode }).catch((e) => toast(e.message));
      toast(mode === 'real' ? `Switched to ${state?.llm.real.label ?? 'real model'}` : 'Switched to the offline mock LLM');
      refresh();
    });
  }
  $('reset-all').addEventListener('click', async () => {
    await api('/admin/incident', { name: 'reset' }).catch((e) => toast(e.message));
    toast('All incidents off');
    refresh();
  });
  $('traffic-on').addEventListener('change', async (e) => {
    await api('/admin/traffic', { on: e.target.checked, rps: state?.traffic.rps ?? 1 }).catch((err) => toast(err.message));
    toast(e.target.checked ? 'Background traffic on' : 'Background traffic off');
    refresh();
  });

  refresh();
  setInterval(refresh, 2000);
})();
