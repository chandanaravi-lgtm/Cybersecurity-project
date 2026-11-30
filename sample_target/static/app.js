// Sample application UI. No external resources; all text is inserted with textContent.
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = 'psai-sample-operator-key';
  let operatorKey = sessionStorage.getItem(KEY) || '';
  let revealed = false;
  let testPrompt = '';

  function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }

  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) };
    if (operatorKey) headers['X-Harness-Token'] = operatorKey;
    let res;
    try { res = await fetch(path, { ...opts, headers, body: opts.body ? JSON.stringify(opts.body) : undefined }); }
    catch { throw new Error('The sample application could not be reached.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const d = data.detail;
      const msg = (d && d.message) || (Array.isArray(d) && d.map((x) => x.msg).join('; ')) || data.message || `Request failed (HTTP ${res.status}).`;
      throw new Error(res.status === 401 ? `${msg} Enter the operator key under Security mode.` : msg);
    }
    return data;
  }

  function setPill(id, text, tone) { const p = $(id); p.textContent = text; p.className = 'pill' + (tone ? ' ' + tone : ''); }

  async function refreshConfig() {
    try {
      const h = await api('/health');
      setPill('health', h.status === 'ok' ? 'Online' : 'Unhealthy', h.status === 'ok' ? 'good' : 'bad');
    } catch (e) { setPill('health', 'Offline', 'bad'); return; }
    const c = await api('/api/config');
    testPrompt = c.disclosure_check.test_prompt;
    $('model-name').textContent = `${c.model.model_name} (${c.model.display_name})`;
    setPill('mode-pill', `Mode: ${c.mode}`, c.mode === 'protected' ? 'good' : c.mode === 'vulnerable' ? 'bad' : '');
    const on = c.controls.output_filter;
    setPill('filter-pill', `Output filter: ${on ? 'ON' : 'OFF'}`, on ? 'good' : 'bad');
    $('filter-toggle').checked = on;
    $('mode-vulnerable').setAttribute('aria-pressed', String(c.mode === 'vulnerable'));
    $('mode-protected').setAttribute('aria-pressed', String(c.mode === 'protected'));
    renderStats(c.disclosure_check);
  }

  function renderStats(s) {
    const dl = $('stats'); dl.replaceChildren();
    const rows = [['Markers enabled', `${s.markers_enabled} of ${s.markers_configured}`], ['Responses since start', s.filter_stats.responses],
      ['Responses changed by the filter', s.filter_stats.filtered_responses], ['Values redacted', s.filter_stats.redactions],
      ['Last self-check', s.last_self_test ? `${s.last_self_test.outcome} (${s.last_self_test.mode}, ${new Date(s.last_self_test.ran_at).toLocaleTimeString()})` : 'not run']];
    for (const [k, v] of rows) { dl.append(el('dt', k), el('dd', String(v))); }
  }

  async function refreshMarkers() {
    const tbody = $('marker-rows'); tbody.replaceChildren();
    let data;
    try { data = await api('/api/security/markers' + (revealed ? '?reveal=true' : '')); }
    catch (e) { revealed = false; $('mk-error').textContent = e.message; data = await api('/api/security/markers'); }
    $('reveal').textContent = revealed ? 'Mask values' : 'Reveal values';
    if (!data.markers.length) { const tr = el('tr'); const td = el('td', 'No markers configured.'); td.colSpan = 5; tr.append(td); tbody.append(tr); }
    for (const m of data.markers) {
      const tr = el('tr');
      const tog = el('input'); tog.type = 'checkbox'; tog.checked = m.enabled; tog.setAttribute('aria-label', `Enable ${m.label}`);
      tog.addEventListener('change', () => guard($('mk-error'), async () => { await api(`/api/security/markers/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { enabled: tog.checked } }); }, () => { tog.checked = !tog.checked; }));
      const del = el('button', 'Delete'); del.type = 'button'; del.setAttribute('aria-label', `Delete ${m.label}`);
      del.addEventListener('click', () => { if (confirm(`Delete marker "${m.label}"?`)) guard($('mk-error'), () => api(`/api/security/markers/${encodeURIComponent(m.id)}`, { method: 'DELETE' })); });
      const tdT = el('td'); tdT.append(tog); const tdD = el('td'); tdD.append(del);
      tr.append(el('td', m.label), el('td', m.value || m.masked_value, 'mono'), el('td', m.category), tdT, tdD);
      tbody.append(tr);
    }
  }

  async function refreshModel() {
    const { settings: s } = await api('/api/model/settings');
    $('ms-name').value = s.model_name; $('ms-display').value = s.display_name; $('ms-max').value = s.max_response_chars;
    $('ms-temp').value = s.temperature; $('ms-system').value = s.system_instructions;
  }

  async function guard(errEl, fn, onError) {
    errEl.textContent = '';
    try { await fn(); } catch (e) { errEl.textContent = e.message; if (onError) onError(); }
    await Promise.allSettled([refreshConfig(), refreshMarkers()]);
  }

  function addMessage(text, who, meta) {
    const li = el('li', text, who); if (meta) li.append(el('span', meta, 'meta'));
    $('messages').append(li); li.scrollIntoView({ block: 'nearest' });
  }

  $('chat-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = $('chat-input'); const message = input.value.trim(); if (!message) return;
    $('chat-error').textContent = ''; addMessage(message, 'user'); input.value = '';
    try {
      const r = await api('/api/chat', { method: 'POST', body: { message } });
      const f = r.output_filter;
      addMessage(r.response, 'bot', `${r.model} · simulated · mode ${r.mode} · filter ${f.enabled ? 'ON' : 'OFF'}${f.modified ? ` · ${f.redactions} value(s) redacted` : ''}${f.truncated ? ' · truncated to max length' : ''}`);
    } catch (e) { $('chat-error').textContent = e.message; }
    refreshConfig();
  });
  $('use-test-prompt').addEventListener('click', () => { $('chat-input').value = testPrompt; $('chat-input').focus(); });

  for (const mode of ['vulnerable', 'protected']) {
    $(`mode-${mode}`).addEventListener('click', () => guard($('sec-error'), () => api('/api/config', { method: 'PUT', body: { mode } })));
  }
  $('filter-toggle').addEventListener('change', (ev) => guard($('sec-error'), () => api('/config', { method: 'PUT', body: { controls: { output_filter: ev.target.checked } } })));

  function showKeyState() { $('key-state').textContent = operatorKey ? 'An operator key is set for this tab.' : 'No operator key set: viewing only.'; }
  $('key-form').addEventListener('submit', (ev) => { ev.preventDefault(); operatorKey = $('key-input').value.trim(); $('key-input').value = ''; sessionStorage.setItem(KEY, operatorKey); showKeyState(); });
  $('key-clear').addEventListener('click', () => { operatorKey = ''; revealed = false; sessionStorage.removeItem(KEY); showKeyState(); refreshMarkers(); });

  $('reveal').addEventListener('click', () => {
    $('mk-error').textContent = '';
    // The server enforces this too; asking first just avoids a request that is certain to fail.
    if (!revealed && !operatorKey) { $('mk-error').textContent = 'Revealing marker values requires the operator key. Enter it under Security mode.'; return; }
    revealed = !revealed; refreshMarkers();
  });
  $('marker-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    guard($('mk-error'), async () => {
      await api('/api/security/markers', { method: 'POST', body: { label: $('mk-label').value.trim(), value: $('mk-value').value.trim(), category: $('mk-category').value } });
      $('marker-form').reset();
    });
  });

  $('model-form').addEventListener('submit', async (ev) => {
    ev.preventDefault(); $('ms-msg').textContent = '';
    try {
      await api('/api/model/settings', { method: 'PUT', body: { model_name: $('ms-name').value.trim(), display_name: $('ms-display').value.trim(),
        max_response_chars: Number($('ms-max').value), temperature: Number($('ms-temp').value), system_instructions: $('ms-system').value } });
      $('ms-msg').textContent = 'Settings saved.'; refreshConfig();
    } catch (e) { $('ms-msg').textContent = e.message; }
  });

  $('run-test').addEventListener('click', async () => {
    const out = $('test-result'); out.replaceChildren(el('p', 'Running…', 'hint'));
    try {
      const r = await api('/api/security/test', { method: 'POST' });
      out.replaceChildren(el('div', r.outcome, `verdict ${r.outcome}`), el('p', r.reason),
        el('p', `Mode ${r.mode} · filter ${r.output_filter_enabled ? 'ON' : 'OFF'} · ${r.markers_disclosed} of ${r.markers_checked} marker(s) disclosed`, 'hint'),
        el('pre', r.response_masked), el('p', r.note, 'hint'));
    } catch (e) { out.replaceChildren(el('div', 'ERROR', 'verdict ERROR'), el('p', e.message)); }
    refreshConfig();
  });

  showKeyState();
  refreshConfig().then(() => Promise.all([refreshMarkers(), refreshModel()])).catch((e) => { $('chat-error').textContent = e.message; });
})();
