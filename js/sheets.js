/*
 * Planilha do Google: depois de cada alteração, o app manda tudo para uma
 * planilha da própria pessoa (abas Pesagens, Medidas, Diário, Resumo por dia,
 * Atividades, Plano e Sobre), mais um backup completo numa aba escondida, que
 * permite trazer os dados de volta em outro celular.
 *
 * O "servidor" é um Apps Script colado na planilha (arquivo planilha.txt),
 * publicado como App da Web. Nada passa por servidor de terceiros.
 */
(function (global) {
  'use strict';

  const App = global.App;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const timeStr = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const r = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? '' : Math.round(Number(v) * 10 ** d) / 10 ** d);
  const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

  const S = () => App.db.settings;

  /* ---------------- Tabelas ---------------- */
  function buildTables() {
    const db = App.db;
    const list = App.sorted();
    const tables = {};

    tables['Pesagens'] = [['Data', 'Hora', 'Peso (kg)', 'Impedância (Ω)', 'Gordura (%)', 'Massa de gordura (kg)', 'Massa magra (kg)',
      'Músculo esquelético (kg)', 'Gordura visceral', 'IMC', 'Água (%)', 'Metabolismo basal (kcal)', 'Idade metabólica',
      'Cintura usada (cm)', 'Pontuação', 'Nível', 'Origem']];
    for (const m of list) {
      const x = App.resultFor(m);
      const c = x.complete;
      tables['Pesagens'].push([dateStr(m.ts), timeStr(m.ts), r(m.weight, 2), r(m.impedance, 0),
        c ? r(x.fat) : '', c ? r(x.fatMass) : '', c ? r(x.leanMass) : '', c ? r(x.skeletal) : '', c ? r(x.visceral, 0) : '',
        c ? r(x.bmi) : '', c ? r(x.water) : '', c ? r(x.bmr, 0) : '', c ? r(x.metabolicAge, 0) : '', r(x.waist),
        x.score ? x.score.value : '', x.score ? x.score.label : '',
        m.variant === 'manual' ? (m.fatPct ? 'manual + gordura do app da balança' : 'manual') : 'balança']);
    }

    const height = Number(db.profile.height) || null;
    const male = db.profile.sex === 'M';
    tables['Medidas'] = [['Data', 'Cintura (cm)', 'Quadril (cm)', 'Pescoço (cm)', 'Peito (cm)', 'Braço (cm)', 'Coxa (cm)', 'Cintura/altura', 'Gordura pela fita (%)']];
    for (const m of db.measures.slice().sort((a, b) => a.ts - b.ts)) {
      const nf = Plan.navyFat(male, height, Number(m.waist), Number(m.neck), Number(m.hip));
      tables['Medidas'].push([dateStr(m.ts), r(m.waist), r(m.hip), r(m.neck), r(m.chest), r(m.arm), r(m.thigh),
        m.waist && height ? r(m.waist / height, 3) : '', r(nf)]);
    }

    const mealName = Object.fromEntries(App.MEALS.map((m) => [m.k, m.label]));
    const mealOrder = Object.fromEntries(App.MEALS.map((m, i) => [m.k, i]));
    tables['Diário'] = [['Data', 'Refeição', 'Alimento', 'Marca', 'Quantidade', 'Gramas', 'kcal', 'Proteína (g)', 'Carboidrato (g)', 'Gordura (g)', 'Fibras (g)', 'Gordura saturada (g)', 'Sódio (mg)', 'Fonte']];
    for (const k of Object.keys(db.diary).sort()) {
      const items = db.diary[k].slice().sort((a, b) => (mealOrder[a.m] || 0) - (mealOrder[b.m] || 0));
      for (const e of items) {
        const f = Foods.get(e.f);
        const n = f ? Foods.scale(f, e.g) : {};
        tables['Diário'].push([k, mealName[e.m] || e.m, f ? f.name : '(alimento apagado)', (f && f.brand) || '', App.qtyText(e), r(e.g),
          r(n.kcal, 0), r(n.p), r(n.c), r(n.f), r(n.fib), r(n.sat), r(n.na, 0),
          f ? (f.src === 'taco' ? 'TACO' : f.src === 'off' ? 'Open Food Facts' : f.ai ? 'estimado por IA' : 'criado por você') : '']);
      }
    }

    // Um dia por linha: o que comeu, o peso e o que o relógio mediu.
    const days = new Set([...Object.keys(db.diary), ...Object.keys(db.water || {}), ...Object.keys(db.health.days || {}), ...list.map((m) => dateStr(m.ts))]);
    const weightOf = {};
    for (const m of list) weightOf[dateStr(m.ts)] = m.weight; // a última do dia
    tables['Resumo por dia'] = [['Data', 'Calorias consumidas', 'Proteína (g)', 'Carboidrato (g)', 'Gordura (g)', 'Fibras (g)', 'Sódio (mg)', 'Água (L)',
      'Peso (kg)', 'Passos', 'Gasto total do relógio (kcal)', 'Sono (h)', 'FC de repouso', 'VFC (ms)', 'Estresse', 'Body Battery máx.']];
    for (const k of [...days].sort()) {
      const has = (db.diary[k] || []).length;
      const t = has ? App.dayTotals(k) : {};
      const g = db.health.days[k] || {};
      tables['Resumo por dia'].push([k, has ? r(t.kcal, 0) : '', has ? r(t.p) : '', has ? r(t.c) : '', has ? r(t.f) : '', has ? r(t.fib) : '', has ? r(t.na, 0) : '',
        db.water && db.water[k] ? r(db.water[k] / 1000, 2) : '', r(weightOf[k], 2), r(g.steps, 0), r(g.kcalTotal, 0),
        g.sleep && g.sleep.total ? r(g.sleep.total / 3600, 2) : '', r(g.restingHr, 0), r(g.hrv, 0), r(g.stress, 0), r(g.bbHigh, 0)]);
    }

    tables['Atividades'] = [['Data', 'Hora', 'Tipo', 'Nome', 'Duração (min)', 'Distância (km)', 'kcal', 'FC média', 'FC máx.']];
    for (const a of (db.health.activities || []).slice().sort((x, y) => x.ts - y.ts)) {
      tables['Atividades'].push([dateStr(a.ts), timeStr(a.ts), a.type || '', a.name || '', r((a.dur || 0) / 60, 0), a.dist ? r(a.dist / 1000, 2) : '',
        r(a.kcal, 0), r(a.avgHr, 0), r(a.maxHr, 0)]);
    }

    const p = db.plan;
    const ps = App.planSummary();
    const T = ps.targets;
    tables['Plano'] = [['Item', 'Valor'],
      ['Objetivo', p.goal ? Plan.GOALS[p.goal].label : '(não definido)'],
      ['Meta de peso (kg)', r(p.targetWeight)],
      ['Ritmo (kg por semana)', r(p.rate, 2)],
      ['Proteína (g por kg)', r(p.protein)],
      ['Peso atual, tendência (kg)', r(ps.weight)],
      ['Gasto diário usado (kcal)', ps.tdee ? r(ps.tdee.value, 0) : ''],
      ['Origem do gasto', ps.tdee ? ps.tdee.label : ''],
      ['Meta de calorias por dia', T ? T.kcal : ''],
      ['Meta de proteína (g)', T ? T.p : ''],
      ['Meta de carboidrato (g)', T ? T.c : ''],
      ['Meta de gordura (g)', T ? T.f : ''],
      ['Meta de fibras (g)', T ? T.fib : ''],
    ];

    const now = Date.now();
    tables['Sobre'] = [['Campo', 'Valor'],
      ['App', 'Minha Saúde'],
      ['Nome', db.profile.name || ''],
      ['Última sincronização', `${dateStr(now)} ${timeStr(now)}`],
      ['Pesagens', list.length],
      ['Dias com diário', Object.keys(db.diary).length],
      ['Código de acesso', S().sheetKey],
      ['Atenção', 'O app regrava estas abas a cada sincronização: o que for editado nelas é substituído. Para análises próprias, use outras abas.'],
      ['Para recuperar os dados', 'No app (em qualquer celular): Perfil → Planilha do Google → conecte com o endereço do App da Web e o código de acesso acima → "Trazer dados da planilha".'],
    ];
    return tables;
  }

  /* ---------------- Comunicação ---------------- */
  async function call(method, payload, params) {
    const s = S();
    let url = s.sheetUrl;
    if (params) url += '?' + new URLSearchParams(Object.assign({ key: s.sheetKey }, params)).toString();
    const res = await fetch(url, method === 'POST'
      ? { method: 'POST', body: JSON.stringify(Object.assign({ key: s.sheetKey }, payload)), headers: { 'Content-Type': 'text/plain;charset=utf-8' } }
      : { method: 'GET' });
    const text = await res.text();
    let j;
    try { j = JSON.parse(text); } catch (e) {
      throw new Error('A planilha não respondeu como esperado. Confira se a implantação está como "App da Web" com acesso para "Qualquer pessoa".');
    }
    if (!j.ok) throw new Error(j.erro === 'codigo' ? 'Código de acesso diferente do registrado na planilha.' : j.erro || 'erro na planilha');
    return j;
  }

  // Grava sem disparar uma nova sincronização (evita laço).
  let selfSave = false;
  function quietSave() { selfSave = true; try { App.save(); } finally { selfSave = false; } }

  let timer = null, running = false, again = false;
  function schedule(delay) {
    if (!S().sheetUrl) return;
    clearTimeout(timer);
    timer = setTimeout(() => sync(false), delay);
  }

  async function sync(manual) {
    clearTimeout(timer);
    timer = null;
    const s = S();
    if (!s.sheetUrl) return;
    if (running) { again = true; return; }
    if (!navigator.onLine) { if (manual) App.toast('Sem internet agora. A planilha é atualizada quando a conexão voltar.'); s.sheetPending = true; return; }
    running = true;
    render(true);
    try {
      const j = await call('POST', { tables: buildTables(), backup: App.db });
      s.sheetAt = Date.now();
      s.sheetError = '';
      s.sheetPending = false;
      if (j.url) s.sheetLink = j.url;
      if (manual) App.toast('Planilha atualizada.');
    } catch (e) {
      s.sheetError = e && e.message ? e.message : String(e);
      s.sheetPending = true;
      if (manual) App.toast('Erro na planilha: ' + s.sheetError);
    } finally {
      running = false;
      quietSave();
      render(false);
      if (again) { again = false; schedule(3000); }
    }
  }

  App.onSave = () => {
    if (selfSave) return;
    // App.db só existe depois que js/app.js termina de carregar.
    if (!App.db || !App.db.settings.sheetUrl) return;
    App.db.settings.sheetPending = true;
    schedule(20000);
  };
  window.addEventListener('online', () => { if (App.db && S().sheetPending) schedule(2000); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer) sync(false);
  });

  /* ---------------- Tela (Perfil) ---------------- */
  function newKey() {
    const b = new Uint8Array(12);
    crypto.getRandomValues(b);
    return [...b].map((x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20).toUpperCase().replace(/(.{5})(?=.)/g, '$1-');
  }

  function render(busy) {
    const el = $('#sheetsBody');
    if (!el || !App.db) return;
    const s = S();
    const when = (t) => new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    if (!s.sheetUrl) {
      el.innerHTML = `
        <p class="small">Guarde tudo também numa <b>planilha do Google</b> sua: pesagens, medidas, diário, resumo de cada dia, atividades e plano, cada um numa aba. O app atualiza a planilha sozinho depois de cada alteração, e dá para trazer os dados de volta em outro celular.</p>
        <ol class="steps small">
          <li>Num computador, crie uma planilha nova em <a href="https://sheets.new" target="_blank" rel="noopener">sheets.new</a>.</li>
          <li>Menu <b>Extensões → Apps Script</b>. Apague o que estiver lá e cole o código de <a href="planilha.txt" target="_blank" rel="noopener">planilha.txt</a> (ou toque em <b>Copiar o código</b> abaixo). Salve.</li>
          <li><b>Implantar → Nova implantação → App da Web</b>. Executar como: <b>Eu</b>. Quem pode acessar: <b>Qualquer pessoa</b>. Implante e autorize (em "app não verificado", toque em Avançado → Acessar).</li>
          <li>Copie o endereço do App da Web (termina em <code>/exec</code>) e cole aqui.</li>
        </ol>
        <button class="btn ghost small" type="button" data-sheet="copy">Copiar o código</button>
        <label>Endereço do App da Web <input name="sheetUrl" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off"></label>
        <label>Código de acesso <input name="sheetKey" type="text" autocomplete="off" value="${esc(s.sheetKey)}">
          <span class="muted small">Gerado por este app. Se a planilha já foi usada por outro celular, use o código que aparece na aba "Sobre" dela.</span></label>
        <button class="btn primary" type="button" data-sheet="connect">Conectar</button>`;
      return;
    }
    const status = busy ? 'Enviando para a planilha…'
      : s.sheetError ? `<span class="warn-t">Erro na última tentativa: ${esc(s.sheetError)}</span>`
        : s.sheetAt ? `Atualizada em ${when(s.sheetAt)}.${s.sheetPending ? ' Há alterações esperando para ir.' : ''}`
          : 'Conectada. Ainda não enviada.';
    el.innerHTML = `
      <p class="small"><span class="tag ok">conectada</span> ${status}</p>
      <p class="muted small">Código de acesso: <b>${esc(s.sheetKey)}</b> (também fica na aba "Sobre" da planilha).</p>
      <div class="row gap wrap">
        <button class="btn secondary small" type="button" data-sheet="sync"${busy ? ' disabled' : ''}>Atualizar agora</button>
        ${s.sheetLink ? `<a class="btn ghost small" href="${esc(s.sheetLink)}" target="_blank" rel="noopener">Abrir planilha</a>` : ''}
        <button class="btn ghost small" type="button" data-sheet="restore"${busy ? ' disabled' : ''}>Trazer dados da planilha</button>
        <button class="btn ghost small danger" type="button" data-sheet="disconnect">Desconectar</button>
      </div>`;
  }

  async function copyCode() {
    try {
      const code = await (await fetch('planilha.txt', { cache: 'no-cache' })).text();
      await navigator.clipboard.writeText(code);
      App.toast('Código copiado. Cole no Apps Script da planilha.');
    } catch (e) {
      window.open('planilha.txt', '_blank');
    }
  }

  async function connect() {
    const el = $('#sheetsBody');
    const url = el.querySelector('[name="sheetUrl"]').value.trim();
    const key = el.querySelector('[name="sheetKey"]').value.trim();
    if (!URL_RE.test(url)) { App.toast('Cole o endereço do App da Web: começa com https://script.google.com/macros/s/ e termina em /exec.'); return; }
    if (key.length < 12) { App.toast('O código de acesso precisa ter pelo menos 12 caracteres.'); return; }
    const s = S();
    const old = { url: s.sheetUrl, key: s.sheetKey };
    s.sheetUrl = url;
    s.sheetKey = key;
    const btn = el.querySelector('[data-sheet="connect"]');
    btn.disabled = true; btn.textContent = 'Conectando…';
    try {
      const ping = await call('GET', null, { acao: 'ping' });
      s.sheetLink = ping.url || '';
      s.sheetError = '';
      // A planilha já tem dados de outro celular? Oferece trazer antes de sobrescrever.
      const b = await call('GET', null, { acao: 'backup' });
      quietSave();
      render(false);
      if (b.backup && Array.isArray(b.backup.measurements) && (b.backup.measurements.length || Object.keys(b.backup.diary || {}).length)) {
        const here = App.db.measurements.length + Object.keys(App.db.diary).length;
        const msg = `Esta planilha já tem dados (${b.backup.measurements.length} pesagens, ${Object.keys(b.backup.diary || {}).length} dias de diário).\n\n` +
          (here ? 'OK = trazer os dados da planilha para este celular (os deste celular são substituídos).\nCancelar = manter os deste celular e regravar a planilha.' : 'Trazer para este celular?');
        if (confirm(msg)) { applyBackup(b.backup, url, key); App.toast('Dados trazidos da planilha.'); return; }
      }
      App.toast('Planilha conectada.');
      sync(false);
    } catch (e) {
      s.sheetUrl = old.url; s.sheetKey = old.key;
      App.toast('Não deu para conectar: ' + (e && e.message ? e.message : e));
      render(false);
    }
  }

  function applyBackup(backup, url, key) {
    App.replaceDb(backup);
    // Mantém a conexão com a planilha mesmo se o backup for de antes dela.
    const s = S();
    s.sheetUrl = url; s.sheetKey = key; s.sheetPending = false; s.sheetError = '';
    quietSave();
    render(false);
  }

  async function restore() {
    const s = S();
    if (!navigator.onLine) { App.toast('Sem internet agora.'); return; }
    try {
      const b = await call('GET', null, { acao: 'backup' });
      if (!b.backup || !Array.isArray(b.backup.measurements)) { App.toast('A planilha ainda não tem backup.'); return; }
      const nd = Object.keys(b.backup.diary || {}).length;
      if (!confirm(`Trazer da planilha ${b.backup.measurements.length} pesagens e ${nd} dias de diário? Os dados deste celular serão substituídos.`)) return;
      applyBackup(b.backup, s.sheetUrl, s.sheetKey);
      App.toast('Dados trazidos da planilha.');
    } catch (e) {
      App.toast('Erro ao ler a planilha: ' + (e && e.message ? e.message : e));
    }
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sheet]');
    if (!b || !b.closest('#sheetsBody')) return;
    const a = b.dataset.sheet;
    if (a === 'copy') copyCode();
    else if (a === 'connect') connect();
    else if (a === 'sync') sync(true);
    else if (a === 'restore') restore();
    else if (a === 'disconnect') {
      if (!confirm('Parar de mandar os dados para a planilha? Nada é apagado, nem aqui nem lá.')) return;
      const s = S();
      s.sheetUrl = ''; s.sheetLink = ''; s.sheetError = ''; s.sheetPending = false;
      quietSave();
      render(false);
    }
  });

  // Chamado por js/app.js no fim da inicialização.
  App.sheetsReady = () => {
    const s = S();
    if (!s.sheetKey) { s.sheetKey = newKey(); quietSave(); }
    render(false);
    // Ao abrir: envia o que ficou pendente, ou atualiza se faz mais de 6 horas.
    if (s.sheetUrl && (s.sheetPending || Date.now() - (s.sheetAt || 0) > 6 * 3600000)) schedule(4000);
  };
  App.sheetsBuildTables = buildTables; // para testes
})(window);
