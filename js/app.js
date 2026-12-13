(function () {
  'use strict';
  const App = window.App; // criado em js/today.js; aqui ganha o acesso aos dados

  /* =========================================================
   * Armazenamento (tudo local, neste aparelho)
   * ========================================================= */
  const STORE_KEY = 'balanca:v1';
  const defaults = () => ({
    profile: { name: '', sex: '', birth: '', height: '', goal: '', waist: '' },
    settings: { fatOffset: 0, btMethod: 'auto', deviceId: '', hcLastSync: 0, hcOrigins: [] },
    measurements: [], // {id, ts, weight, impedance, variant}
    health: Garmin.emptyStore(), // dados do relógio Garmin (veja js/garmin.js)
    measures: [],     // fita métrica: {id, ts, waist, hip, neck, chest, arm, thigh} em cm
    plan: Plan.defaultPlan(),
    diary: {},        // { 'AAAA-MM-DD': [{id, m: refeição, f: alimento, g: gramas, q: quantidade, u: porção}] }
    water: {},        // { 'AAAA-MM-DD': ml }
    foods: { custom: [], portions: {}, usage: {} }, // alimentos criados e mais usados
  });

  // Aceita dados antigos (de versões anteriores ou de backup) e completa o que faltar.
  function normalizeDb(d) {
    const base = defaults();
    const out = {
      profile: Object.assign(base.profile, d.profile),
      settings: Object.assign(base.settings, d.settings),
      measurements: Array.isArray(d.measurements) ? d.measurements.filter((m) => m && Number.isFinite(m.ts) && Number.isFinite(m.weight)) : [],
      health: Garmin.normalize(d.health),
      measures: Array.isArray(d.measures) ? d.measures.filter((m) => m && Number.isFinite(m.ts)) : [],
      plan: Object.assign(base.plan, d.plan),
      diary: d.diary && typeof d.diary === 'object' ? d.diary : {},
      water: d.water && typeof d.water === 'object' ? d.water : {},
      foods: Object.assign(base.foods, d.foods),
    };
    // A cintura ficava só no perfil (um valor, sobrescrito a cada atualização): vira a primeira medida do histórico.
    if (Number(out.profile.waist) && !out.measures.length) {
      out.measures.push({ id: 'w' + Date.now().toString(36), ts: Date.now(), waist: Number(out.profile.waist) });
    }
    out.profile.waist = '';
    // A meta de peso passou para o plano.
    if (Number(out.profile.goal) && !Number(out.plan.targetWeight)) out.plan.targetWeight = Number(out.profile.goal);
    out.profile.goal = '';
    return out;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return normalizeDb(raw ? JSON.parse(raw) : {});
    } catch (e) {
      return defaults();
    }
  }
  let db = load();
  // IMPORTANTE: a chave STORE_KEY e o applicationId do Android (com.minhabalanca.app)
  // nunca devem mudar, mesmo com o app tendo outro nome: mudar qualquer um deles
  // faz o app "esquecer" todos os dados salvos.
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
    catch (e) { toast('Não foi possível salvar os dados neste aparelho.'); }
    scheduleBackup();
    if (App.onSave) App.onSave(); // planilha do Google (js/sheets.js)
  }

  // No app Android, cada alteração também vai (alguns segundos depois) para um
  // arquivo em Documentos/MinhaSaude, que sobrevive até à desinstalação do app.
  let backupTimer = null;
  function scheduleBackup() {
    if (!Native.isApp) return;
    clearTimeout(backupTimer);
    backupTimer = setTimeout(runBackup, 8000);
  }
  async function runBackup() {
    clearTimeout(backupTimer);
    backupTimer = null;
    if (!db.measurements.length && !Object.keys(db.diary).length && !db.measures.length) return; // nada a guardar ainda
    try {
      db.settings.autoBackupAt = Date.now();
      db.settings.autoBackupPath = await Native.autoBackup(JSON.stringify(db), Health.keyOf(new Date()));
      db.settings.autoBackupError = '';
    } catch (e) {
      db.settings.autoBackupError = e && e.message ? e.message : String(e);
    }
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch (e) { /* já avisado em save() */ }
    renderBackupStatus();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && backupTimer) runBackup();
  });

  function renderBackupStatus() {
    const el = document.getElementById('backupStatus');
    if (!el) return;
    const s = db.settings;
    const when = (t) => new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    if (Native.isApp) {
      el.innerHTML = s.autoBackupError
        ? `<span class="warn-t">O backup automático falhou: ${esc(s.autoBackupError)}</span> Use "Fazer backup" e salve no Google Drive.`
        : s.autoBackupAt
          ? `Backup automático ligado. O último foi em ${when(s.autoBackupAt)}, em <b>${esc(s.autoBackupPath || 'Documentos/MinhaSaude')}</b>. Essa pasta continua no celular mesmo se o app for desinstalado.`
          : 'Backup automático ligado: depois de cada alteração, uma cópia vai para <b>Documentos/MinhaSaude</b> no celular.';
    } else {
      el.innerHTML = s.lastBackup
        ? `Último backup feito em ${when(s.lastBackup)}.`
        : 'Você ainda não fez nenhum backup nesta versão do app.';
    }
  }
  save(); // grava já as migrações de formato (cintura e meta que ficavam no perfil)
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const sorted = () => db.measurements.slice().sort((a, b) => a.ts - b.ts);
  // Cintura válida numa data: a última medida até ela; se não houver, a primeira depois.
  function waistAt(ts) {
    const list = db.measures.filter((x) => Number(x.waist)).sort((a, b) => a.ts - b.ts);
    if (!list.length) return null;
    let w = null;
    for (const x of list) if (x.ts <= ts + 12 * 3600000) w = x.waist;
    return Number(w || list[0].waist);
  }
  const profileForCalc = (m) => Object.assign({}, db.profile, {
    fatOffset: db.settings.fatOffset,
    waist: waistAt(m ? m.ts : Date.now()) || '',
  });
  const profileComplete = () => !!(db.profile.sex && db.profile.birth && Number(db.profile.height));

  /* =========================================================
   * Utilidades de UI
   * ========================================================= */
  const $ = (s) => document.querySelector(s);
  const fmt = (n, d = 1) => (n == null || !Number.isFinite(n) ? '--' : n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function goto(view) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', (b.dataset.views || b.dataset.goto).split(' ').includes(view)));
    document.querySelectorAll('.subnav button').forEach((b) => b.classList.toggle('on', b.dataset.goto === view));
    if (App.views[view]) App.views[view]();
    if (view === 'history') renderHistory();
    if (view === 'health') {
      renderHealth();
      if (Native.isApp) {
        renderHc();
        if (db.settings.hcLastSync && Date.now() - db.settings.hcLastSync > 15 * 60000) hcSync(false);
      }
    }
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goto(b.dataset.goto)));

  /* =========================================================
   * Cartões de resultado
   * ========================================================= */
  function noteFor(r) {
    if (!r.complete) return 'Complete o perfil para ver os índices corporais.';
    if (r.fatFromApp) return 'Peso e gordura digitados do app da balança; os demais índices são estimados a partir deles. Toque em um índice para ver como é calculado.';
    if (!r.hasImpedance) return 'A balança não enviou impedância nesta pesagem, então os índices foram estimados pelo IMC. Suba descalço e fique parado até o fim para medir a bioimpedância.';
    return 'Peso e impedância são medidos; os demais índices são estimativas calculadas com equações científicas publicadas. Toque em um índice para ver como é calculado.';
  }

  // Medição de ~30 dias antes (no mínimo 5 dias), para a análise de tendência.
  function pastFor(m, list) {
    const older = list.filter((x) => x.ts <= m.ts - 5 * 86400000);
    if (!older.length) return null;
    const target = m.ts - 30 * 86400000;
    return older.reduce((a, b) => (Math.abs(b.ts - target) < Math.abs(a.ts - target) ? b : a));
  }

  function analysisFor(m) {
    const p = profileForCalc(m);
    const r = Body.compute(p, m);
    if (!r.complete) return { r, a: null };
    const pm = pastFor(m, sorted());
    const past = pm ? Body.compute(profileForCalc(pm), pm) : null;
    const days = pm ? Math.round((m.ts - pm.ts) / 86400000) : 0;
    return { r, a: Body.analyze(r, past, days) };
  }

  let currentResult = null;

  function renderLatest() {
    const list = sorted();
    $('#setupCard').hidden = profileComplete();
    $('#profileName').textContent = db.profile.name ? 'de ' + db.profile.name : '';
    const strip = Health.stripHTML(db.health);
    $('#healthStrip').hidden = !strip;
    $('#healthStrip').innerHTML = strip;
    const last = list[list.length - 1];
    if (!last) {
      ['#resultsTitle', '#scoreCard', '#levelCard', '#analysisCard', '#metricsTitle', '#resultsNote'].forEach((s) => { $(s).hidden = true; });
      $('#results').innerHTML = '';
      App.refresh();
      return;
    }
    const { r, a } = analysisFor(last);
    currentResult = r;
    $('#resultsTitle').hidden = false;
    $('#resultsTitle').textContent = 'Última medição · ' + new Date(last.ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    $('#scoreCard').hidden = !a;
    $('#levelCard').hidden = !a;
    $('#analysisCard').hidden = !a;
    if (a) {
      $('#scoreCard').innerHTML = Metrics.scoreHTML(r);
      $('#levelCard').innerHTML = Metrics.levelHTML(r, Body.nextLevel(r), personalBest());
      $('#analysisCard').innerHTML = '<h2 class="card-title">Análise</h2>' + Metrics.analysisHTML(a);
    }
    $('#metricsTitle').hidden = false;
    $('#results').innerHTML = Metrics.cardsHTML(r);
    $('#resultsNote').hidden = false;
    $('#resultsNote').textContent = noteFor(r);
    App.refresh();
    if (state === 'idle') {
      setWeight(last.weight, 'done');
      showDelta(last, list[list.length - 2]);
    }
  }

  function showDelta(cur, prev) {
    const el = $('#deltaLine');
    el.className = 'delta';
    if (!cur || !prev) { el.textContent = ''; return; }
    const d = cur.weight - prev.weight;
    if (Math.abs(d) < 0.05) { el.textContent = 'Igual à pesagem anterior'; return; }
    el.classList.add(d < 0 ? 'down' : 'up');
    el.textContent = (d < 0 ? '▼ ' : '▲ ') + fmt(Math.abs(d), 2) + ' kg desde a pesagem anterior';
  }

  /* =========================================================
   * Bluetooth — leitura dos anúncios da balança
   * ========================================================= */
  let state = 'idle'; // idle | scanning | measuring | finalizing
  let leScan = null;
  let watchAbort = null;
  let watchedDevice = null;
  let recent = [];        // leituras recentes p/ detectar estabilidade
  let best = null;        // melhor leitura estável
  let finalizeTimer = null;
  let scanTimeout = null;
  let debugOn = false;

  function setWeight(kg, mode) {
    const el = $('#liveWeight');
    el.textContent = kg == null ? '--,-' : fmt(kg, kg >= 100 ? 1 : 2);
    el.className = 'weight' + (mode ? ' ' + mode : '');
  }
  function setStatus(html) { $('#statusLine').innerHTML = html; }
  function setButton() {
    const b = $('#btnWeigh');
    const active = state !== 'idle';
    b.textContent = active ? 'Parar' : 'Pesar';
    b.className = 'btn big ' + (active ? 'stop' : 'primary');
  }

  function showBtHelp(reason) {
    $('#btHelp').hidden = false;
    $('#btHelpReason').innerHTML = reason;
    // No iPhone as instruções do chrome://flags não se aplicam.
    $('#btHelpTitle').textContent = IS_IOS ? 'Bluetooth no iPhone' : 'Falta liberar o Bluetooth no Chrome';
    $('#btHelpChrome').hidden = IS_IOS;
    $('#btHelpChromeNote').hidden = IS_IOS;
  }

  async function startWeigh() {
    $('#btHelp').hidden = true;
    if (Native.isApp) {
      // App Android: Bluetooth nativo, sem precisar de chrome://flags.
      recent = []; best = null;
      try {
        await Native.ble.start(onAdvertisement);
        return began('app');
      } catch (e) {
        stopWeigh(true);
        const msg = e && e.message ? e.message : String(e);
        log('Falha ao iniciar Bluetooth: ' + msg);
        setStatus(/permission/i.test(msg)
          ? 'O app precisa da permissão de <b>Dispositivos próximos</b> e <b>Localização</b> para achar a balança. Toque em <b>Pesar</b> e permita.'
          : esc(msg) + ' Toque em <b>Pesar</b> para tentar de novo.');
        return;
      }
    }
    if (!window.isSecureContext) {
      showBtHelp('O app precisa ser aberto por um endereço https:// para usar o Bluetooth.');
      return;
    }
    if (!navigator.bluetooth) {
      showBtHelp(IS_IOS
        ? 'O Safari e o Chrome do iPhone não têm Bluetooth para sites. Abra o app pelo navegador <b>Bluefy</b> (App Store).'
        : 'Este navegador não tem Bluetooth web. Use o Google Chrome no Android.');
      return;
    }
    recent = []; best = null;
    const method = db.settings.btMethod;
    const errors = [];

    // Bluefy (iPhone): escuta os anúncios de todos os aparelhos, sem seletor.
    if (typeof navigator.bluetooth.watchAdvertisements === 'function') {
      try { await startGlobalWatch(); return began('scan'); }
      catch (e) { errors.push(e); if (isUserCancel(e)) return; }
    }

    if (method === 'auto' || method === 'scan') {
      try { await startLEScan(); return began('scan'); }
      catch (e) { errors.push(e); if (isUserCancel(e)) return; }
    }
    if (method === 'auto' || method === 'device') {
      try { await startDeviceWatch(); return began('device'); }
      catch (e) { errors.push(e); if (isUserCancel(e)) return; }
    }
    stopWeigh(true);
    log('Falha ao iniciar: ' + errors.map((e) => e && (e.message || e)).join(' | '));
    if (IS_IOS) {
      showBtHelp('O Bluefy não liberou a leitura dos sinais da balança (' + esc(errors[errors.length - 1]?.message || 'recurso desligado') + '). Nos ajustes do Bluefy, ligue <b>Enable BLE Advertisements</b>, feche o Bluefy por completo e abra de novo.');
      return;
    }
    showBtHelp('O Chrome não liberou a leitura dos sinais da balança (' + esc(errors[errors.length - 1]?.message || 'recurso desligado') + ').');
  }

  let globalWatch = false;
  async function startGlobalWatch() {
    navigator.bluetooth.addEventListener('advertisementreceived', onAdvertisement);
    try {
      await navigator.bluetooth.watchAdvertisements();
      globalWatch = true;
    } catch (e) {
      navigator.bluetooth.removeEventListener('advertisementreceived', onAdvertisement);
      throw e;
    }
  }

  function isUserCancel(e) {
    if (e && e.name === 'NotFoundError' && /cancel/i.test(e.message || '')) {
      setStatus('Busca cancelada. Toque em <b>Pesar</b> para tentar de novo.');
      return true;
    }
    if (e && e.name === 'NotAllowedError') {
      setStatus('Permissão de Bluetooth negada. Toque em <b>Pesar</b> e permita o acesso.');
      return true;
    }
    return false;
  }

  async function startLEScan() {
    if (typeof navigator.bluetooth.requestLEScan !== 'function') throw new Error('requestLEScan indisponível');
    leScan = await navigator.bluetooth.requestLEScan({ acceptAllAdvertisements: true, keepRepeatedDevices: true });
    navigator.bluetooth.addEventListener('advertisementreceived', onAdvertisement);
  }

  async function startDeviceWatch() {
    if (typeof navigator.bluetooth.requestDevice !== 'function') throw new Error('requestDevice indisponível');
    let device = null;
    if (db.settings.deviceId && typeof navigator.bluetooth.getDevices === 'function') {
      try {
        const devices = await navigator.bluetooth.getDevices();
        device = devices.find((d) => d.id === db.settings.deviceId) || null;
      } catch (e) { /* segue para o seletor */ }
    }
    if (!device) {
      setStatus('Suba na balança para ela ligar e escolha <b>ADV</b>, <b>Chipsea-BLE</b> ou similar na lista.');
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalManufacturerData: OKOK.MANUFACTURER_IDS,
      });
    }
    if (typeof device.watchAdvertisements !== 'function') throw new Error('watchAdvertisements indisponível');
    watchedDevice = device;
    device.addEventListener('advertisementreceived', onAdvertisement);
    watchAbort = new AbortController();
    await device.watchAdvertisements({ signal: watchAbort.signal });
    db.settings.deviceId = device.id;
    save();
  }

  function began(how) {
    state = 'scanning';
    setButton();
    setWeight(null, 'live');
    $('#deltaLine').textContent = '';
    setStatus('Procurando a balança… <b>suba nela descalço</b> e fique parado.');
    log('Leitura iniciada (' + (how === 'app' ? 'Bluetooth do app' : how === 'scan' ? 'escuta geral' : 'balança escolhida') + ')');
    clearTimeout(scanTimeout);
    scanTimeout = setTimeout(() => {
      if (state === 'scanning') {
        stopWeigh(true);
        setStatus('A balança não foi encontrada. Suba nela para acordá-la e toque em <b>Pesar</b> de novo. ' + (IS_IOS
          ? 'No Bluefy, confira se <b>Enable BLE Advertisements</b> está ligado nos ajustes dele (depois de ligar, feche e abra o Bluefy).'
          : 'Se persistir, veja o <b>Diagnóstico</b> no Perfil.'));
      }
    }, 60000);
  }

  function stopWeigh(silent) {
    clearTimeout(finalizeTimer);
    clearTimeout(scanTimeout);
    if (leScan) { try { leScan.stop(); } catch (e) {} leScan = null; }
    if (navigator.bluetooth) navigator.bluetooth.removeEventListener('advertisementreceived', onAdvertisement);
    if (globalWatch) {
      globalWatch = false;
      try { if (typeof navigator.bluetooth.unwatchAdvertisements === 'function') navigator.bluetooth.unwatchAdvertisements(); } catch (e) {}
    }
    if (watchAbort) { watchAbort.abort(); watchAbort = null; }
    if (watchedDevice) { watchedDevice.removeEventListener('advertisementreceived', onAdvertisement); watchedDevice = null; }
    if (Native.isApp) Native.ble.stop();
    simStop();
    state = 'idle';
    setButton();
    if (!silent) {
      setStatus('Leitura parada.');
      renderLatest();
    }
  }

  function onAdvertisement(event) {
    const reading = OKOK.parseManufacturerData(event.manufacturerData);
    if (debugOn) logAdvertisement(event, reading);
    if (!reading || state === 'idle') return;
    onReading(reading, event.device);
  }

  function onReading(r, device) {
    if (state === 'scanning') {
      state = 'measuring';
      clearTimeout(scanTimeout);
      if (device && device.id && device.id !== 'sim') { db.settings.deviceId = device.id; save(); }
    }
    const now = Date.now();
    setWeight(r.weight, 'live');

    // Estabilidade: usa a flag da balança quando existe; senão, 3 leituras iguais em 1,5 s.
    recent.push({ t: now, w: r.weight });
    recent = recent.filter((x) => now - x.t < 4000);
    let stable = r.stable;
    if (stable == null) {
      const same = recent.filter((x) => Math.abs(x.w - r.weight) < 0.06);
      stable = same.length >= 3 && now - same[0].t >= 1500;
    }

    if (state === 'finalizing' && best && Math.abs(r.weight - best.weight) > 0.3) {
      // Mudou de peso (desceu e subiu, por exemplo): recomeça.
      clearTimeout(finalizeTimer);
      state = 'measuring';
      best = null;
    }

    if (!stable) {
      if (state === 'measuring') setStatus('Medindo… fique parado.');
      return;
    }

    if (!best) best = Object.assign({}, r);
    else {
      best.weight = r.weight;
      if (r.impedance) best.impedance = r.impedance;
    }

    if (state !== 'finalizing') {
      state = 'finalizing';
      setWeight(r.weight, 'done');
      const waitsImpedance = r.variant === 'V20' || r.variant === 'C0';
      if (waitsImpedance && !r.impedance) {
        setStatus('Peso estável. Medindo a bioimpedância… <b>continue descalço</b>.');
        finalizeTimer = setTimeout(finalize, 10000);
      } else {
        finalizeTimer = setTimeout(finalize, 1200);
      }
    }
    if (best.impedance && !best.closing) {
      best.closing = true; // agenda uma única vez, mesmo com muitos quadros chegando
      clearTimeout(finalizeTimer);
      finalizeTimer = setTimeout(finalize, 400);
    }
  }

  function finalize() {
    if (!best) return;
    const m = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      ts: Date.now(),
      weight: Math.round(best.weight * 100) / 100,
      impedance: best.impedance ? Math.round(best.impedance * 10) / 10 : null,
      variant: best.variant,
    };
    const list = sorted();
    const prev = list[list.length - 1];
    const dup = prev && m.ts - prev.ts < 90000 && Math.abs(prev.weight - m.weight) < 0.1;
    if (dup) {
      Object.assign(prev, { weight: m.weight, impedance: m.impedance || prev.impedance });
    } else {
      db.measurements.push(m);
    }
    save();
    stopWeigh(true);
    if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    setWeight(m.weight, 'done');
    showDelta(m, dup ? list[list.length - 2] : prev);
    setStatus(m.impedance ? 'Pesagem salva com bioimpedância ✓' : 'Pesagem salva ✓');
    renderLatest();
  }

  $('#btnWeigh').addEventListener('click', () => {
    if (state === 'idle') startWeigh();
    else stopWeigh(false);
  });

  /* =========================================================
   * Diagnóstico
   * ========================================================= */
  const logLines = [];
  let lastLogged = '';
  function log(line) {
    const t = new Date().toLocaleTimeString('pt-BR');
    logLines.unshift(t + '  ' + line);
    if (logLines.length > 120) logLines.length = 120;
    $('#debugLog').textContent = logLines.join('\n');
  }
  function logAdvertisement(ev, reading) {
    const name = (ev.device && ev.device.name) || ev.name || '(sem nome)';
    const parts = [];
    if (ev.manufacturerData) {
      const md = ev.manufacturerData;
      const entries = typeof md.entries === 'function' && !Array.isArray(md) ? [...md.entries()] : Object.entries(md);
      for (const [k, dv] of entries) {
        const b = OKOK.bytesOf(dv);
        if (b) parts.push('0x' + Number(k).toString(16).padStart(4, '0') + ': ' + OKOK.hex(b));
      }
    }
    if (!parts.length && !OKOK.looksLikeScaleName(name)) return; // ignora ruído
    const summary = reading
      ? ` → ${reading.variant} ${fmt(reading.weight, 2)} kg${reading.impedance ? ' ' + reading.impedance + ' Ω' : ''}${reading.stable ? ' estável' : ''}`
      : '';
    const line = `${name} rssi=${ev.rssi ?? '?'} ${parts.join(' | ') || 'sem manufacturer data'}${summary}`;
    if (line === lastLogged) return;
    lastLogged = line;
    log(line);
  }
  $('#debugToggle').addEventListener('change', (e) => { debugOn = e.target.checked; });
  $('#btnClearLog').addEventListener('click', () => { logLines.length = 0; $('#debugLog').textContent = ''; });

  // Simulação: gera quadros V20 reais e passa pelo mesmo decodificador.
  let simTimer = null;
  function simStop() { clearInterval(simTimer); simTimer = null; }
  $('#btnSimulate').addEventListener('click', () => {
    if (state !== 'idle') stopWeigh(true);
    goto('weigh');
    const list = sorted();
    const target = Math.round(((list.length ? list[list.length - 1].weight : 74) + (Math.random() - 0.55) * 0.8) * 20) / 20;
    const imp = Math.round(480 + Math.random() * 60);
    began('scan');
    let step = 0;
    simTimer = setInterval(() => {
      step++;
      let w, stable = false, z = 0;
      if (step < 8) w = target * (step / 8) + (Math.random() - 0.5) * 2;
      else if (step < 12) w = target + (Math.random() - 0.5) * 0.3;
      else { w = target; stable = true; if (step > 18) z = imp; }
      const frame = OKOK.buildV20Frame(Math.max(2.1, w), z, stable);
      onAdvertisement({
        device: { id: 'sim', name: 'ADV (simulação)' },
        rssi: -60,
        manufacturerData: new Map([[0x20ca, new DataView(frame.buffer)]]),
      });
      if (step > 30) simStop();
    }, 350);
  });

  /* =========================================================
   * Histórico
   * ========================================================= */
  let range = 30;
  $('#rangeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    range = Number(b.dataset.range);
    document.querySelectorAll('#rangeSeg button').forEach((x) => x.classList.toggle('on', x === b));
    renderChart();
  });

  function renderHistory() {
    renderChart();
    const list = sorted().reverse();
    const out = [];
    let group = '';
    const best = personalBest();
    list.forEach((m, i) => {
      const d = new Date(m.ts);
      let g = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
      g = g.charAt(0).toUpperCase() + g.slice(1);
      if (g !== group) { group = g; out.push(`<div class="list-group">${esc(g)}</div>`); }
      const r = Body.compute(profileForCalc(m), m);
      const prev = list[i + 1];
      const diff = prev ? m.weight - prev.weight : 0;
      const dcls = Math.abs(diff) < 0.05 ? '' : diff < 0 ? 'down' : 'up';
      const dtxt = prev && dcls ? (diff < 0 ? '▼ ' : '▲ ') + fmt(Math.abs(diff), 1) : '';
      const meta = [
        d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' }) + ' · ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        r.fat != null ? 'gordura ' + fmt(r.fat, 1) + '%' : null,
        r.score ? 'nota ' + r.score.value + (best && best.id === m.id ? ' (recorde)' : '') : null,
      ].filter(Boolean).join(' · ');
      out.push(`<button class="item" data-id="${esc(m.id)}"><span class="w">${fmt(m.weight, 2)} kg</span><span class="d ${dcls}">${dtxt}</span><span class="meta">${esc(meta)}</span></button>`);
    });
    $('#historyList').innerHTML = out.length ? out.join('') : '<div class="card muted">Nenhuma pesagem ainda.</div>';
  }

  $('#historyList').addEventListener('click', (e) => {
    const b = e.target.closest('.item');
    if (b) openDetail(b.dataset.id);
  });

  function renderChart() {
    const el = $('#chart');
    const all = sorted();
    const since = range ? Date.now() - range * 86400000 : 0;
    const pts = all.filter((m) => m.ts >= since);
    if (pts.length < 2) {
      el.innerHTML = `<div class="chart-empty">${pts.length ? 'Faça mais uma pesagem para ver o gráfico.' : 'Sem pesagens neste período.'}</div>`;
      $('#chartSummary').textContent = '';
      return;
    }
    const W = Math.max(280, el.clientWidth || 320), H = 210;
    const padL = 38, padR = 10, padT = 12, padB = 26;
    const goal = Number(db.plan.targetWeight) || null;
    let lo = Math.min(...pts.map((p) => p.weight)), hi = Math.max(...pts.map((p) => p.weight));
    if (goal && goal > lo - 5 && goal < hi + 5) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
    const span = Math.max(1, hi - lo);
    lo = Math.floor(lo - span * 0.15); hi = Math.ceil(hi + span * 0.15);
    const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts;
    const x = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - padR);
    const y = (w) => padT + (1 - (w - lo) / (hi - lo)) * (H - padT - padB);

    const grid = [];
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const v = lo + ((hi - lo) * i) / steps;
      grid.push(`<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-label" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v, 0)}</text>`);
    }
    const dfmt = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    grid.push(`<text class="axis-label" x="${padL}" y="${H - 6}">${dfmt(t0)}</text><text class="axis-label" x="${W - padR}" y="${H - 6}" text-anchor="end">${dfmt(t1)}</text>`);

    const line = pts.map((p, i) => (i ? 'L' : 'M') + x(p.ts).toFixed(1) + ' ' + y(p.weight).toFixed(1)).join(' ');
    const area = line + ` L${x(t1).toFixed(1)} ${H - padB} L${x(t0).toFixed(1)} ${H - padB} Z`;
    const dots = pts.length <= 40 ? pts.map((p) => `<circle class="dot" cx="${x(p.ts).toFixed(1)}" cy="${y(p.weight).toFixed(1)}" r="3.5"><title>${fmt(p.weight, 2)} kg</title></circle>`).join('') : '';
    const goalLine = goal && goal >= lo && goal <= hi
      ? `<line class="goal" x1="${padL}" x2="${W - padR}" y1="${y(goal)}" y2="${y(goal)}"/><text class="goal-label" x="${W - padR}" y="${y(goal) - 5}" text-anchor="end">meta ${fmt(goal, 1)}</text>`
      : '';
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico do peso">${grid.join('')}${goalLine}<path class="area" d="${area}"/><path class="line" d="${line}"/>${dots}</svg>`;

    const diff = pts[pts.length - 1].weight - pts[0].weight;
    $('#chartSummary').textContent = `${pts.length} pesagens · variação de ${diff > 0 ? '+' : ''}${fmt(diff, 2)} kg no período` +
      (goal ? ` · faltam ${fmt(Math.abs(pts[pts.length - 1].weight - goal), 1)} kg para a meta` : '');
  }

  let detailId = null;
  function openDetail(id) {
    const m = db.measurements.find((x) => x.id === id);
    if (!m) return;
    detailId = id;
    $('#detailTitle').textContent = new Date(m.ts).toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' });
    const { r, a } = analysisFor(m);
    detailResult = r;
    $('#detailBody').innerHTML =
      (a ? `<div class="card score-card">${Metrics.scoreHTML(r)}</div><div class="card level-card">${Metrics.levelHTML(r, Body.nextLevel(r), null)}</div><div class="card analysis-card">${Metrics.analysisHTML(a)}</div>` : '') +
      `<div class="metrics">${Metrics.cardsHTML(r)}</div>`;
    $('#detailDialog').showModal();
  }
  let detailResult = null;

  // Explicação de cada índice
  function openInfo(key, r) {
    if (!r) return;
    $('#infoTitle').textContent = Metrics.label(key);
    $('#infoBody').innerHTML = Metrics.infoHTML(key, r);
    $('#infoDialog').showModal();
  }
  $('#results').addEventListener('click', (e) => {
    const b = e.target.closest('[data-metric]');
    if (b) openInfo(b.dataset.metric, currentResult);
  });
  $('#detailBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-metric]');
    if (b) openInfo(b.dataset.metric, detailResult);
  });
  $('#infoClose').addEventListener('click', () => $('#infoDialog').close());
  ['#infoDialog', '#detailDialog'].forEach((s) => {
    $(s).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  });
  $('#detailClose').addEventListener('click', () => $('#detailDialog').close());
  $('#detailDelete').addEventListener('click', () => {
    if (!detailId || !confirm('Apagar esta medição? Não dá para desfazer.')) return;
    db.measurements = db.measurements.filter((x) => x.id !== detailId);
    save();
    $('#detailDialog').close();
    renderHistory();
    renderLatest();
    toast('Medição apagada.');
  });

  $('#manualForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const w = parseFloat(String($('#manualWeight').value).replace(',', '.'));
    if (!(w >= 2 && w <= 250)) return toast('Informe um peso entre 2 e 250 kg.');
    db.measurements.push({ id: Date.now().toString(36), ts: Date.now(), weight: w, impedance: null, variant: 'manual' });
    save();
    $('#manualWeight').value = '';
    renderHistory();
    renderLatest();
    toast('Peso adicionado.');
  });

  /* =========================================================
   * Saúde — dados do relógio Garmin
   * ========================================================= */
  let healthDay = null;      // dia mostrado nos cartões (AAAA-MM-DD)
  let healthRange = 30;
  let healthSeries = 'steps';

  const seriesSel = $('#seriesSel');
  seriesSel.innerHTML = Object.entries(Health.SERIES).map(([k, d]) => `<option value="${k}">${d.label}</option>`).join('');

  function healthKeys() {
    return Object.keys(db.health.days).filter((k) => {
      const d = db.health.days[k];
      return d.steps || d.restingHr || d.sleep || d.hrv;
    }).sort();
  }

  function renderHealth() {
    const keys = healthKeys();
    const has = keys.length > 0 || db.health.activities.length > 0;
    $('#healthEmpty').hidden = has;
    $('#healthMain').hidden = !has;
    $('#btnGarminClear').hidden = !has;
    $('#garminPick').className = 'btn file-btn ' + (has ? 'secondary' : 'primary');
    const imp = db.health.importedAt;
    if (has && !$('#garminStatus').dataset.busy) {
      $('#garminStatus').textContent = `${keys.length} dias e ${db.health.activities.length} atividades guardados` +
        (keys.length ? ` (${Health.dateOf(keys[0]).toLocaleDateString('pt-BR')} a ${Health.dateOf(keys[keys.length - 1]).toLocaleDateString('pt-BR')})` : '') +
        (imp ? ` · última importação em ${new Date(imp).toLocaleDateString('pt-BR')}` : '') + '.';
    }
    if (!has) return;

    if (!healthDay || !db.health.days[healthDay]) healthDay = keys[keys.length - 1] || null;
    renderHealthDay();

    const a = Health.analyze(db.health, sorted());
    $('#healthAnalysis').innerHTML = a ? Health.analysisHTML(a) : '<p class="muted">Sem dados suficientes.</p>';
    renderHealthChart();
    $('#activityList').innerHTML = Health.activitiesHTML(db.health.activities, 15);
  }

  function renderHealthDay() {
    const keys = healthKeys();
    if (!healthDay) { $('#dayTitle').textContent = ''; $('#dayTiles').innerHTML = ''; return; }
    const i = keys.indexOf(healthDay);
    const d = Health.dateOf(healthDay);
    const today = Health.keyOf(new Date());
    const rel = healthDay === today ? 'Hoje · ' : healthDay === Health.addDays(today, -1) ? 'Ontem · ' : '';
    let t = rel + d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#dayTitle').textContent = t.charAt(0).toUpperCase() + t.slice(1);
    $('#dayPrev').disabled = i <= 0;
    $('#dayNext').disabled = i < 0 || i >= keys.length - 1;
    $('#dayTiles').innerHTML = Health.dayHTML(db.health, healthDay);
  }

  function stepDay(dir) {
    const keys = healthKeys();
    const i = keys.indexOf(healthDay);
    const j = i + dir;
    if (j >= 0 && j < keys.length) { healthDay = keys[j]; renderHealthDay(); }
  }
  $('#dayPrev').addEventListener('click', () => stepDay(-1));
  $('#dayNext').addEventListener('click', () => stepDay(1));

  function renderHealthChart() {
    const el = $('#healthChart');
    const def = Object.assign({}, Health.SERIES[healthSeries]);
    const pts = Health.seriesPoints(db.health, sorted(), healthSeries, healthRange);
    if (def.goal) def.goalValue = def.goal(Object.values(db.health.days));
    if (healthSeries === 'weight' && Number(db.plan.targetWeight)) def.goalValue = Number(db.plan.targetWeight);
    el.innerHTML = Health.chartHTML(pts, def, el.clientWidth);
    $('#seriesInfo').textContent = def.info;
    if (pts.length) {
      const vals = pts.map((p) => p.v);
      const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
      const f = (v) => (healthSeries === 'sleep' ? Health.hm(v * 3600) : fmt(v, def.dec) + (def.unit ? ' ' + def.unit : ''));
      $('#healthChartSummary').textContent = `Média ${f(mean)} · mín. ${f(Math.min(...vals))} · máx. ${f(Math.max(...vals))}` +
        (def.goalValue != null && def.kind === 'bar' ? ` · meta atingida em ${vals.filter((v) => v >= def.goalValue).length} de ${vals.length} dias` : '');
    } else $('#healthChartSummary').textContent = '';
  }

  seriesSel.addEventListener('change', () => { healthSeries = seriesSel.value; renderHealthChart(); });
  $('#healthRange').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    healthRange = Number(b.dataset.range);
    document.querySelectorAll('#healthRange button').forEach((x) => x.classList.toggle('on', x === b));
    renderHealthChart();
  });
  // Tocar num cartão do dia abre o gráfico daquele índice.
  $('#dayTiles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-series]');
    if (!b) return;
    healthSeries = b.dataset.series;
    seriesSel.value = healthSeries;
    renderHealthChart();
    $('#healthChart').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  $('#garminFile').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const status = $('#garminStatus');
    status.dataset.busy = '1';
    try {
      const { data, read } = await Garmin.parseFiles(files, (msg) => { status.textContent = msg; });
      const nDays = Object.keys(data.days).length;
      if (!nDays && !data.activities.length) {
        status.textContent = read
          ? 'Não encontrei dados de saúde nesse arquivo. Confira se é o .zip da exportação do Garmin Connect.'
          : 'Não consegui ler esse arquivo.';
        return;
      }
      const { store, newDays, newActs } = Garmin.merge(db.health, data);
      db.health = store;
      save();
      healthDay = null;
      delete status.dataset.busy;
      renderHealth();
      renderLatest();
      const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
      toast(`Garmin: ${pl(nDays, 'dia lido', 'dias lidos')} (${newDays} ${newDays === 1 ? 'novo' : 'novos'}) e ${pl(data.activities.length, 'atividade', 'atividades')} (${newActs} ${newActs === 1 ? 'nova' : 'novas'}).`);
    } catch (err) {
      status.textContent = 'Erro ao ler o arquivo: ' + (err && err.message ? err.message : err);
    } finally {
      delete status.dataset.busy;
    }
  });

  /* ---------- Health Connect (app Android) ---------- */
  let hcBusy = false;
  let hcState = null; // { status, granted, error }
  const GARMIN_PKG = 'com.garmin.android.apps.connectmobile';
  const ORIGIN_NAMES = {
    [GARMIN_PKG]: 'Garmin Connect',
    'com.google.android.apps.fitness': 'Google Fit',
    'com.sec.android.app.shealth': 'Samsung Health',
    'com.google.android.apps.healthdata': 'Health Connect',
  };

  async function refreshHcState() {
    if (!Native.isApp) return;
    try {
      const status = await Native.hc.availability();
      const granted = status === 'available' ? await Native.hc.granted() : null;
      hcState = { status, granted };
    } catch (e) {
      hcState = { status: 'error', error: e && e.message ? e.message : String(e) };
    }
    renderHc();
  }

  function renderHc() {
    const card = $('#hcCard');
    card.hidden = !Native.isApp;
    if (!Native.isApp || !hcState) return;
    const g = hcState.granted;
    const connected = !!(g && g.count > 0);
    const badge = $('#hcBadge'), text = $('#hcText'), btn = $('#hcConnect');
    $('#hcSync').hidden = !connected;
    $('#hcSettings').hidden = !connected;
    btn.hidden = connected;
    badge.className = 'tag ' + (connected ? 'ok' : 'warn');
    badge.textContent = connected ? 'conectado' : 'desconectado';
    $('#hcSync').disabled = hcBusy;
    if (hcBusy) { text.textContent = 'Sincronizando com o Health Connect…'; return; }
    if (hcState.status === 'unavailable') {
      badge.textContent = 'indisponível';
      text.innerHTML = 'O Health Connect não está disponível neste celular. Ele já vem no Android 14 ou mais novo; no Android 9 a 13, instale-o pela Play Store.';
      btn.textContent = 'Abrir na Play Store';
      return;
    }
    if (hcState.status === 'update_required') {
      text.textContent = 'O Health Connect precisa ser atualizado na Play Store.';
      btn.textContent = 'Atualizar Health Connect';
      return;
    }
    if (hcState.status === 'error') {
      text.textContent = 'Erro ao acessar o Health Connect: ' + hcState.error;
      btn.textContent = 'Tentar de novo';
      return;
    }
    if (!connected) {
      text.innerHTML = 'Conecte para o app puxar sozinho os dados que o <b>Garmin Connect</b> grava no celular: passos, sono, frequência cardíaca e treinos.' +
        '<br><br>Antes, no app Garmin Connect, ative o envio: <b>Configurações → Apps conectados → Health Connect</b>, e libere tudo.';
      btn.textContent = 'Conectar ao Health Connect';
      return;
    }
    const last = db.settings.hcLastSync;
    const origins = (db.settings.hcOrigins || []).map((o) => ORIGIN_NAMES[o] || o);
    const hasGarmin = (db.settings.hcOrigins || []).includes(GARMIN_PKG);
    let html = last
      ? `Última sincronização: ${new Date(last).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`
      : 'Ainda não sincronizado.';
    html += ` ${g.count} de ${g.total} tipos de dado liberados.`;
    if (origins.length) html += ` Fontes: ${esc(origins.join(', '))}.`;
    if (last && !hasGarmin) {
      html += '<br><br><b>Nada do Garmin chegou ainda.</b> No app Garmin Connect, vá em Configurações → Apps conectados → Health Connect, ative e libere todos os dados. Depois toque em Sincronizar agora.';
    }
    if (g.count < g.total) html += '<br>Toque em <b>Permissões</b> para liberar os tipos que faltam.';
    text.innerHTML = html;
  }

  async function hcSync(manual) {
    if (!Native.isApp || hcBusy) return;
    hcBusy = true;
    renderHc();
    try {
      const status = await Native.hc.availability();
      if (status !== 'available') { hcState = { status }; return; }
      const g = await Native.hc.granted();
      hcState = { status, granted: g };
      if (!g.count) return;
      const today = Health.keyOf(new Date());
      // Primeira vez: até 1 ano (se o Android liberar o histórico); depois, só as últimas 2 semanas.
      const span = db.settings.hcLastSync ? 14 : (g.history ? 365 : 31);
      const res = await Native.hc.read(Health.addDays(today, -(span - 1)), today);
      const data = { days: {}, activities: res.activities || [] };
      for (const d of res.days || []) {
        const { date, ...rest } = d;
        if (date && Object.keys(rest).length) data.days[date] = rest;
      }
      const { store, newDays, newActs } = Garmin.merge(db.health, data);
      db.health = store;
      db.settings.hcLastSync = Date.now();
      db.settings.hcOrigins = res.origins || [];
      save();
      if (res.errors && res.errors.length) log('Health Connect: ' + res.errors.join(' | '));
      renderLatest();
      if ($('#view-health').classList.contains('active')) renderHealth();
      if (manual) toast(`Health Connect: ${Object.keys(data.days).length} dias lidos (${newDays} novos), ${newActs} ${newActs === 1 ? 'treino novo' : 'treinos novos'}.`);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      hcState = Object.assign({}, hcState, { error: msg });
      log('Erro no Health Connect: ' + msg);
      if (manual) toast('Erro ao ler o Health Connect: ' + msg);
    } finally {
      hcBusy = false;
      renderHc();
    }
  }

  $('#hcConnect').addEventListener('click', async () => {
    if (!hcState || hcState.status === 'error') await refreshHcState();
    if (hcState.status !== 'available') { Native.hc.openSettings().catch(() => {}); return; }
    try {
      const g = await Native.hc.authorize();
      hcState.granted = g;
      renderHc();
      if (g.count) hcSync(true);
      else toast('Nenhuma permissão liberada. Toque em Conectar e marque os dados que quer trazer.');
    } catch (e) {
      toast('Não foi possível abrir as permissões: ' + (e && e.message ? e.message : e));
    }
  });
  $('#hcSync').addEventListener('click', () => hcSync(true));
  $('#hcSettings').addEventListener('click', () => Native.hc.openSettings().catch(() => Native.hc.authorize().then(refreshHcState)));

  $('#btnGarminClear').addEventListener('click', () => {
    if (!confirm('Apagar todos os dados do Garmin guardados neste celular? As pesagens não são afetadas.')) return;
    db.health = Garmin.emptyStore();
    save();
    healthDay = null;
    $('#garminStatus').textContent = '';
    renderHealth();
    renderLatest();
    toast('Dados do Garmin apagados.');
  });

  /* =========================================================
   * Perfil, ajustes e dados
   * ========================================================= */
  function fillForms() {
    const pf = $('#profileForm');
    pf.name.value = db.profile.name || '';
    pf.birth.value = db.profile.birth || '';
    pf.height.value = db.profile.height || '';
    pf.querySelectorAll('input[name="sex"]').forEach((r) => { r.checked = r.value === db.profile.sex; });
    const sf = $('#settingsForm');
    sf.fatOffset.value = db.settings.fatOffset || 0;
    sf.btMethod.value = db.settings.btMethod || 'auto';
  }

  $('#profileForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    db.profile = {
      name: f.name.value.trim(),
      sex: (f.querySelector('input[name="sex"]:checked') || {}).value || '',
      birth: f.birth.value,
      height: Number(f.height.value) || '',
      goal: '',
      waist: '',
    };
    save();
    renderLatest();
    toast('Perfil salvo.');
  });

  $('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    db.settings.fatOffset = Number(String(f.fatOffset.value).replace(',', '.')) || 0;
    db.settings.btMethod = f.btMethod.value;
    save();
    renderLatest();
    toast('Ajustes salvos.');
  });

  $('#btnForget').addEventListener('click', async () => {
    if (watchedDevice && watchedDevice.forget) { try { await watchedDevice.forget(); } catch (e) {} }
    db.settings.deviceId = '';
    save();
    toast('Balança esquecida. Na próxima pesagem ela será procurada de novo.');
  });

  function download(name, text, type) {
    if (Native.isApp) {
      // O WebView do Android não baixa arquivos: salva e abre o menu de compartilhar (Drive, Arquivos, e-mail…).
      Native.saveFile(name, text).catch((e) => {
        if (!/cancel/i.test(String(e && e.message))) toast('Não foi possível salvar o arquivo: ' + (e && e.message ? e.message : e));
      });
      return;
    }
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const today = () => Health.keyOf(new Date()); // data local (toISOString seria UTC)

  $('#btnCsv').addEventListener('click', () => {
    const n = (v, d) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(d).replace('.', ','));
    const rows = [['Data', 'Hora', 'Peso (kg)', 'Impedância (ohm)', 'Pontuação', 'Tipo corporal', 'IMC', 'Gordura (%)', 'Massa de gordura (kg)', 'Gordura visceral', 'Massa magra (kg)', 'Músculo esquelético (kg)', 'Massa muscular (kg)', 'Água (%)', 'Proteína (%)', 'Massa óssea (kg)', 'Metabolismo (kcal)', 'Idade metabólica'].join(';')];
    sorted().forEach((m) => {
      const r = Body.compute(profileForCalc(m), m);
      const d = new Date(m.ts);
      rows.push([
        d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        n(m.weight, 2), n(m.impedance, 0), r.score ? r.score.value : '', r.bodyType || '',
        n(r.bmi, 1), n(r.fat, 1), n(r.fatMass, 1), n(r.visceral, 0), n(r.leanMass, 1), n(r.skeletal, 1), n(r.muscleMass, 1),
        n(r.water, 1), n(r.protein, 1), n(r.bone, 1), n(r.bmr, 0), n(r.metabolicAge, 0),
      ].join(';'));
    });
    download('pesagens-' + today() + '.csv', '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  });

  $('#btnBackup').addEventListener('click', () => {
    db.settings.lastBackup = Date.now();
    save();
    download('backup-minha-saude-' + today() + '.json', JSON.stringify(db, null, 2), 'application/json');
    renderBackupStatus();
  });

  $('#fileRestore').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.measurements)) throw new Error('formato');
      const nd = Object.keys(d.diary || {}).length;
      if (!confirm(`Restaurar ${d.measurements.length} pesagens${nd ? ` e ${nd} dias de diário` : ''} deste backup? Os dados atuais serão substituídos.`)) return;
      replaceDb(d);
      toast('Backup restaurado.');
    } catch (err) {
      toast('Arquivo de backup inválido.');
    }
  });

  // Troca todos os dados pelos de um backup (arquivo ou planilha).
  function replaceDb(d) {
    db = normalizeDb(d);
    save();
    fillForms();
    healthDay = null;
    renderLatest();
    renderHealth();
    renderBackupStatus();
  }

  // Melhor pontuação de todas as pesagens com bioimpedância (o recorde pessoal).
  let bestCache = null;
  function personalBest() {
    const key = db.measurements.length + ':' + db.measures.length + ':' + (db.measurements[db.measurements.length - 1] || {}).ts + ':' + db.settings.fatOffset + JSON.stringify(db.profile);
    if (bestCache && bestCache.key === key) return bestCache.best;
    let best = null;
    for (const m of db.measurements) {
      if (!m.impedance && !m.fatPct) continue;
      const r = Body.compute(profileForCalc(m), m);
      if (r.score && (!best || r.score.value > best.value)) best = { id: m.id, ts: m.ts, value: r.score.value, label: r.score.label, fat: r.fat, weight: m.weight };
    }
    bestCache = { key, best };
    return best;
  }

  /* =========================================================
   * Ponte para os outros módulos de tela (js/today.js)
   * ========================================================= */
  Object.defineProperty(App, 'db', { get: () => db, configurable: true });
  Object.assign(App, {
    save, toast, goto, runBackup, replaceDb, sorted, profileForCalc, waistAt, personalBest, fmt, esc, $,
    resultFor: (m) => Body.compute(profileForCalc(m), m),
    analysisFor,
    renderLatest: () => renderLatest(),
    log: (s) => log(s),
  });

  /* =========================================================
   * Início
   * ========================================================= */
  var IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (Native.isApp) {
    // No app o Bluetooth é nativo: essas opções do Chrome não se aplicam.
    $('#settingsForm select[name="btMethod"]').closest('label').hidden = true;
    $('#btnForget').hidden = true;
    $('#healthEmpty').innerHTML = '<strong>Traga os dados do seu relógio Garmin</strong><p>Toque em <b>Conectar ao Health Connect</b> acima. O app passa a puxar sozinho os passos, o sono, a frequência cardíaca e os treinos que o Garmin Connect grava no celular.</p>';
    $('#importTitle').textContent = 'Importar do Garmin Connect (opcional)';
    $('#importAppNote').hidden = false;
  }
  // Navegador sem Bluetooth (Safari/Chrome do iPhone, Firefox): a pesagem é digitada.
  if (!Native.isApp && !navigator.bluetooth) {
    $('#btnWeigh').hidden = true;
    $('#quickWeigh').hidden = false;
    setStatus(IS_IOS
      ? 'Para ler a balança (com bioimpedância) no iPhone, abra o app pelo navegador <b>Bluefy</b>: veja o passo a passo em Perfil → Instalar no iPhone. Aqui no Safari/Chrome, digite o peso.'
      : 'Este navegador não tem Bluetooth para sites. Digite o peso (ou use o Chrome no Android para ler a balança).');
  }
  if (IS_IOS) {
    // As opções de modo de leitura são do Chrome do Android.
    $('#settingsForm select[name="btMethod"]').closest('label').hidden = true;
    $('#btnForget').hidden = true;
    $('#iosCard').hidden = false;
    if (navigator.bluetooth) $('#iosBluefyOk').hidden = false;
  }
  $('#quickWeigh').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const w = parseFloat(String(f.weight.value).replace(',', '.'));
    const fat = parseFloat(String(f.fat.value).replace(',', '.'));
    if (!(w >= 2 && w <= 250)) return toast('Informe um peso entre 2 e 250 kg.');
    if (f.fat.value && !(fat >= 3 && fat <= 70)) return toast('A gordura precisa estar entre 3% e 70%.');
    const list = sorted();
    const m = { id: Date.now().toString(36), ts: Date.now(), weight: w, impedance: null, variant: 'manual' };
    if (fat) m.fatPct = fat;
    db.measurements.push(m);
    save();
    f.reset();
    setWeight(w, 'done');
    showDelta(m, list[list.length - 1]);
    renderLatest();
    toast('Pesagem salva.');
  });

  fillForms();
  setButton();
  renderLatest();
  renderBackupStatus();
  App.ready();
  App.sheetsReady();
  if (Native.isApp) {
    refreshHcState().then(() => { if (db.settings.hcLastSync) hcSync(false); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      refreshHcState().then(() => {
        if (db.settings.hcLastSync && Date.now() - db.settings.hcLastSync > 15 * 60000) hcSync(false);
      });
    });
  }
  if (!profileComplete()) $('#setupCard').hidden = false;
  window.addEventListener('resize', () => {
    if ($('#view-history').classList.contains('active')) renderChart();
    if ($('#view-health').classList.contains('active')) renderHealthChart();
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:' && !Native.isApp) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
