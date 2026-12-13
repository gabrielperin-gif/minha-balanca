/*
 * Telas novas: Hoje (painel), Diário alimentar, Medidas (fita métrica) e o
 * Plano (metas). Carrega antes de js/app.js, que preenche `App` com o acesso
 * aos dados e chama App.ready() no fim da inicialização.
 */
(function (global) {
  'use strict';

  const App = (global.App = { views: {}, refresh() {}, ready() {} });

  const $ = (s) => document.querySelector(s);
  const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '--' : n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = (v) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const keyOf = (d) => Health.keyOf(d);
  const todayKey = () => keyOf(new Date());
  const addDays = (k, n) => Health.addDays(k, n);
  const DAY = 86400000;
  const pl = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;

  const MEALS = [
    { k: 'cafe', label: 'Café da manhã', from: 4 },
    { k: 'almoco', label: 'Almoço', from: 10.5 },
    { k: 'lanche', label: 'Lanche', from: 15 },
    { k: 'jantar', label: 'Jantar', from: 18.5 },
    { k: 'ceia', label: 'Ceia', from: 21.5 },
  ];
  const MEAL_BY = Object.fromEntries(MEALS.map((m) => [m.k, m]));
  function mealNow() {
    const d = new Date();
    const h = d.getHours() + d.getMinutes() / 60;
    let cur = 'ceia';
    for (const m of MEALS) if (h >= m.from) cur = m.k;
    return h < 4 ? 'ceia' : cur;
  }

  const db = () => App.db;
  function syncFoods() { Foods.setUserData(db().foods); }

  /* =========================================================
   * Contas do dia
   * ========================================================= */
  function entryNutrients(e) {
    const f = Foods.get(e.f);
    return f ? Foods.scale(f, e.g) : {};
  }
  function dayTotals(k) {
    const list = db().diary[k] || [];
    const t = {};
    for (const e of list) Foods.add(t, entryNutrients(e));
    t._n = list.length;
    return t;
  }
  const loggedKcal = (k) => ((db().diary[k] || []).length ? dayTotals(k).kcal || 0 : null);

  // Tudo o que o painel e o diário precisam, calculado uma vez por renderização.
  function context() {
    const d = db();
    const list = App.sorted();
    const last = list[list.length - 1] || null;
    const lastImp = list.slice().reverse().find((m) => m.impedance || m.fatPct) || null;
    const r = last ? App.resultFor(last) : null;
    const rImp = lastImp ? (lastImp === last ? r : App.resultFor(lastImp)) : null;
    const trend = Plan.weightTrend(list);
    const weight = trend.length ? trend[trend.length - 1].trend : null;
    const male = d.profile.sex === 'M';
    const age = Body.ageAt(d.profile.birth, Date.now());
    const height = Number(d.profile.height) || null;
    const bmr = r && r.complete ? r.bmr : null;
    const today = todayKey();
    const tdee = Plan.tdee({ plan: d.plan, today, addDays, bmr, health: d.health, measurements: list, diaryKcal: loggedKcal });
    const targets = weight ? Plan.targets({ plan: d.plan, tdee: tdee && tdee.value, bmr, weight, height, male, age }) : null;
    const slope = Plan.weightSlope(list, Date.now() - 28 * DAY, Date.now());
    return { d, list, last, lastImp, r, rImp, trend, weight, male, age, height, bmr, today, tdee, targets, slope };
  }

  /* =========================================================
   * Pedacinhos de interface
   * ========================================================= */
  function bar(value, target, opts = {}) {
    if (!target) return '';
    const pct = Math.min(100, (value / target) * 100);
    const over = value > target * (opts.tol || 1.1);
    const cls = opts.max ? (value > target ? 'bad' : 'ok') : over ? 'warn' : value >= target * 0.9 ? 'ok' : '';
    return `<div class="progress ${cls}"><span style="width:${pct.toFixed(1)}%"></span></div>`;
  }
  function macroRow(label, v, t, unit = 'g') {
    return `<div class="macro"><div class="macro-top"><span>${label}</span><span><b>${fmt(v)}</b>${t ? ` / ${fmt(t)}` : ''} ${unit}</span></div>${bar(v || 0, t)}</div>`;
  }
  function ring(value, target, big, small) {
    const C = 2 * Math.PI * 42;
    const frac = target ? Math.min(1, value / target) : 0;
    const cls = !target ? '' : value > target * 1.08 ? 'warn' : 'ok';
    return `<div class="kcal-ring ${cls}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" class="track"/><circle cx="50" cy="50" r="42" class="fill" stroke-dasharray="${(frac * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 50 50)"/></svg><div class="kcal-num">${big}<small>${small}</small></div></div>`;
  }
  const weeksText = (w) => (w < 1.5 ? `${Math.max(1, Math.round(w * 7))} dias` : w < 9 ? `${Math.round(w)} semanas` : `${Math.round(w / 4.35)} meses`);
  const dateIn = (weeks) => new Date(Date.now() + weeks * 7 * DAY).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

  /* =========================================================
   * HOJE
   * ========================================================= */
  function renderToday() {
    const c = context();
    const { d, targets: T } = c;
    const out = [];
    const hasProfile = d.profile.sex && d.profile.birth && Number(d.profile.height);

    const empty = !c.list.length && !Object.keys(d.diary).length && !d.measures.length;
    if (empty) {
      out.push(`<div class="card notice"><strong>Já usava o app antes?</strong><p>Traga seus dados de volta em <b>Perfil → Restaurar backup</b>.${Native.isApp ? ' O app guarda cópias automáticas na pasta <b>Documentos/MinhaSaude</b> do celular.' : ''}</p><button class="btn secondary" data-goto="profile">Restaurar backup</button></div>`);
    } else if (!Native.isApp && (!d.settings.lastBackup || Date.now() - d.settings.lastBackup > 14 * DAY)) {
      out.push(`<div class="card notice warn"><strong>Faça um backup</strong><p>Na versão de navegador, os dados ficam só neste navegador. ${d.settings.lastBackup ? 'O último backup foi há mais de 2 semanas.' : 'Você ainda não fez nenhum backup.'}</p><button class="btn secondary" data-act="backup">Fazer backup agora</button></div>`);
    }

    if (!hasProfile) {
      out.push(`<div class="card notice"><strong>Comece pelo perfil</strong><p>Sexo, nascimento e altura são usados para calcular sua composição corporal, seu gasto calórico e suas metas.</p><button class="btn secondary" data-goto="profile">Preencher perfil</button></div>`);
    } else if (!c.last) {
      out.push(`<div class="card notice"><strong>Faça a primeira pesagem</strong><p>Com o peso, o app calcula seu metabolismo e monta as metas de calorias e proteína.</p><button class="btn secondary" data-goto="weigh">Ir para a balança</button></div>`);
    }

    // ---- Calorias do dia ----
    const k = c.today;
    const tot = dayTotals(k);
    const eaten = tot.kcal || 0;
    const g = d.health.days[k] || {};
    if (T) {
      const left = T.kcal - eaten;
      out.push(`<div class="card today-kcal">
        <div class="row between"><h2 class="card-title">Alimentação de hoje</h2><button class="btn ghost small" data-act="add" data-meal="${mealNow()}">+ Adicionar</button></div>
        <div class="kcal-wrap">
          ${ring(eaten, T.kcal, fmt(Math.abs(left)), left >= 0 ? 'kcal restantes' : 'kcal acima')}
          <div class="kcal-facts">
            <div><span class="muted">Meta</span><b>${fmt(T.kcal)} kcal</b></div>
            <div><span class="muted">Consumido</span><b>${fmt(eaten)} kcal</b></div>
            ${g.kcalTotal ? `<div><span class="muted">Gasto (relógio)</span><b>${fmt(g.kcalTotal)} kcal</b></div>` : ''}
            ${g.kcalTotal && eaten ? `<div><span class="muted">Saldo até agora</span><b class="${eaten - g.kcalTotal < 0 ? 'ok-t' : 'warn-t'}">${eaten - g.kcalTotal > 0 ? '+' : '−'}${fmt(Math.abs(eaten - g.kcalTotal))} kcal</b></div>` : ''}
          </div>
        </div>
        <div class="macros">
          ${macroRow('Proteína', tot.p || 0, T.p)}
          ${macroRow('Carboidrato', tot.c || 0, T.c)}
          ${macroRow('Gordura', tot.f || 0, T.f)}
          ${macroRow('Fibras', tot.fib || 0, T.fib)}
        </div>
        ${!tot._n ? '<p class="muted small">Nada registrado hoje. Toque em <b>+ Adicionar</b> e escreva, por exemplo, <i>1 ovo, 100 g de arroz, 100 g de patinho</i>.</p>' : ''}
      </div>`);
    }

    // ---- Plano e meta ----
    out.push(planCardHTML(c));

    // ---- Nível do físico ----
    if (c.rImp && c.rImp.complete && c.rImp.score) {
      const s = c.rImp.score;
      const nl = Body.nextLevel(c.rImp);
      const best = App.personalBest();
      let hint = '';
      if (nl && nl.top) hint = 'Nível máximo. Agora é manter.';
      else if (nl) {
        const opt = nl.fatLoss != null ? `perca <b>${fmt(nl.fatLoss, 1)} kg de gordura</b>` : nl.leanGain != null ? `ganhe <b>${fmt(nl.leanGain, 1)} kg de músculo</b>` : 'melhore gordura e músculo';
        hint = `Para chegar a <b>${esc(nl.target)}</b> (${nl.at}): ${opt}${nl.both != null ? ` — ou −${fmt(nl.both, 1)} kg de gordura e +${fmt(nl.both, 1)} kg de músculo` : ''}.`;
      }
      out.push(`<button class="card level-mini" data-goto="weigh">
        <div class="score-ring sm ${s.level}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" class="track"/><circle cx="50" cy="50" r="42" class="fill" stroke-dasharray="${((s.value / 100) * 2 * Math.PI * 42).toFixed(1)} ${(2 * Math.PI * 42).toFixed(1)}" transform="rotate(-90 50 50)"/></svg><div class="score-num">${s.value}</div></div>
        <div class="level-text">
          <div class="muted small">Nível do físico · ${s.tier + 1} de ${s.tiers}</div>
          <div class="score-label">${esc(s.label)}</div>
          <div class="tier-dots">${Array.from({ length: s.tiers }, (_, i) => `<i class="${i <= s.tier ? 'on' : ''}"></i>`).join('')}</div>
          <div class="small">${hint}</div>
          ${best && best.value > s.value ? `<div class="muted small">Recorde: ${best.value} em ${new Date(best.ts).toLocaleDateString('pt-BR')}</div>` : ''}
        </div>
      </button>`);
    }

    // ---- Corpo: peso, gordura, cintura ----
    out.push(bodyTilesHTML(c));

    // ---- Relógio ----
    const strip = Health.stripHTML(d.health);
    if (strip) out.push(`<button class="card strip" data-goto="health">${strip}</button>`);

    // ---- Semana ----
    out.push(weekHTML(c));

    $('#todayMain').innerHTML = out.join('');
  }

  function planCardHTML(c) {
    const { d, targets: T, tdee } = c;
    const p = d.plan;
    if (!c.last || !c.height) return '';
    if (!p.goal) {
      return `<div class="card notice"><strong>Monte o seu plano</strong><p>Escolha o objetivo (perder gordura, manter ou ganhar massa) e a meta de peso. O app calcula as calorias e macros do dia com base no seu gasto real: balança, relógio e diário.</p><button class="btn primary" data-act="plan">Montar plano</button></div>`;
    }
    const target = Number(p.targetWeight) || null;
    const w = c.weight;
    let prog = '';
    if (target) {
      const start = Number(p.startWeight) || w;
      const total = Math.abs(start - target);
      const done = total ? Math.max(0, Math.min(1, (start - w) / (start - target))) : 1;
      const proj = Plan.projection({ plan: p, weight: w, plannedKgPerWeek: T ? Math.abs(T.kgPerWeek) : 0, actualKgPerWeek: c.slope ? c.slope.perDay * 7 : null });
      prog = `<div class="goal-line"><span>${fmt(start, 1)} kg</span><b>${fmt(w, 1)} kg</b><span>meta ${fmt(target, 1)} kg</span></div>
        <div class="progress ok"><span style="width:${(done * 100).toFixed(1)}%"></span></div>
        <p class="small">${proj && proj.done ? '🎯 Meta atingida! Que tal definir a próxima?' : `Faltam <b>${fmt(Math.abs(w - target), 1)} kg</b>.` +
          (proj && proj.plannedWeeks ? ` No ritmo do plano, cerca de ${weeksText(proj.plannedWeeks)} (${dateIn(proj.plannedWeeks)}).` : '') +
          (proj && proj.actualWeeks ? ` No seu ritmo real das últimas semanas (${proj.actualKgPerWeek > 0 ? '+' : '−'}${fmt(Math.abs(proj.actualKgPerWeek), 2)} kg/sem.), ${weeksText(proj.actualWeeks)}.` : '') +
          (proj && proj.actualKgPerWeek != null && !proj.actualWeeks ? ` Nas últimas semanas o peso ${Math.abs(proj.actualKgPerWeek) < 0.05 ? 'ficou estável' : proj.actualKgPerWeek > 0 ? 'subiu' : 'caiu'} (${proj.actualKgPerWeek > 0 ? '+' : '−'}${fmt(Math.abs(proj.actualKgPerWeek), 2)} kg/sem.).` : '')}</p>`;
    }
    const src = tdee ? `<p class="muted small">Gasto diário: <b>${fmt(tdee.value)} kcal</b>, ${esc(tdee.label)}.${T && T.note ? ' ' + esc(T.note) : ''}</p>` : '';
    return `<div class="card">
      <div class="row between"><h2 class="card-title">Plano · ${esc(Plan.GOALS[p.goal].label)}</h2><button class="btn ghost small" data-act="plan">Editar</button></div>
      ${prog}
      ${T ? `<p class="small">Meta diária: <b>${fmt(T.kcal)} kcal</b> · proteína <b>${fmt(T.p)} g</b> · carboidrato ${fmt(T.c)} g · gordura ${fmt(T.f)} g${T.kgPerWeek ? ` · ritmo esperado ${fmt(Math.abs(T.kgPerWeek), 2)} kg/semana` : ''}.</p>` : ''}
      ${src}
    </div>`;
  }

  function bodyTilesHTML(c) {
    const { d, r } = c;
    const tiles = [];
    if (c.last) {
      const prev = c.trend.length > 7 ? c.trend.filter((x) => x.ts <= Date.now() - 7 * DAY).pop() : null;
      const dw = prev ? c.weight - prev.trend : null;
      tiles.push(`<button class="metric" data-goto="history"><div class="label">Peso (tendência)</div><div class="value">${fmt(c.weight, 1)}<small>kg</small></div><div class="sub">${dw != null ? `${dw > 0 ? '▲' : dw < 0 ? '▼' : ''} ${fmt(Math.abs(dw), 1)} kg em 7 dias` : `última: ${fmt(c.last.weight, 2)} kg`}</div></button>`);
    }
    if (c.rImp && c.rImp.complete) {
      tiles.push(`<button class="metric" data-goto="weigh"><div class="label">Gordura</div><div class="value">${fmt(c.rImp.fat, 1)}<small>%</small></div><div class="sub">${fmt(c.rImp.fatMass, 1)} kg · massa magra ${fmt(c.rImp.leanMass, 1)} kg</div></button>`);
    }
    const ms = d.measures.filter((m) => Number(m.waist)).sort((a, b) => a.ts - b.ts);
    if (ms.length) {
      const lastM = ms[ms.length - 1];
      const ref = ms.filter((m) => m.ts <= lastM.ts - 21 * DAY).pop() || (ms.length > 1 ? ms[0] : null);
      const dd = ref ? lastM.waist - ref.waist : null;
      const days = Math.round((Date.now() - lastM.ts) / DAY);
      const whtr = c.height ? lastM.waist / c.height : null;
      tiles.push(`<button class="metric" data-goto="measures"><div class="label">Cintura</div><div class="value">${fmt(lastM.waist, 1)}<small>cm</small></div><div class="sub">${dd != null ? `${dd > 0 ? '▲' : dd < 0 ? '▼' : ''} ${fmt(Math.abs(dd), 1)} cm desde ${new Date(ref.ts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}` : ''}${whtr ? `${dd != null ? ' · ' : ''}cintura/altura ${fmt(whtr, 2)}` : ''}</div>${days > 14 ? `<div class="sub warn-t">medida há ${days} dias · medir de novo</div>` : ''}</button>`);
    } else if (c.height) {
      tiles.push(`<button class="metric" data-goto="measures"><div class="label">Cintura</div><div class="value">--</div><div class="sub">Toque para registrar. A cintura entra na pontuação e no histórico.</div></button>`);
    }
    return tiles.length ? `<div class="metrics">${tiles.join('')}</div>` : '';
  }

  function weekHTML(c) {
    const { targets: T, today } = c;
    const days = [];
    for (let i = 1; i <= 7; i++) {
      const k = addDays(today, -i);
      if ((db().diary[k] || []).length) days.push(dayTotals(k));
    }
    const lines = [];
    if (days.length) {
      const avg = (key) => days.reduce((s, t) => s + (t[key] || 0), 0) / days.length;
      const kc = avg('kcal'), pr = avg('p');
      lines.push(`Diário preenchido em ${days.length} dos últimos 7 dias. Média de <b>${fmt(kc)} kcal</b>${T ? ` (meta ${fmt(T.kcal)})` : ''} e <b>${fmt(pr)} g de proteína</b>${T ? ` (meta ${fmt(T.p)})` : ''}.`);
      if (T) {
        if (pr < T.p * 0.85) lines.push('A proteína ficou abaixo da meta: ela é o que segura os músculos enquanto a gordura cai. Ovos, carnes magras, frango, peixe, iogurte e leguminosas ajudam.');
        if (T.goal === 'lose' && kc > T.kcal * 1.08) lines.push('As calorias ficaram acima da meta nesta semana; o ritmo de perda vai ser menor que o planejado.');
        if (T.goal === 'lose' && kc < T.kcal * 0.8) lines.push('Você comeu bem menos que a meta. Déficit grande demais costuma custar músculo e disposição; tente chegar mais perto dela.');
        const fib = avg('fib');
        if (fib < T.fib * 0.7) lines.push(`Fibras em ${fmt(fib)} g por dia, abaixo das ${fmt(T.fib)} g recomendadas: inclua feijão, verduras, frutas e grãos integrais.`);
        const na = avg('na');
        if (na > 2300) lines.push(`Sódio médio de ${fmt(na)} mg por dia, acima do limite de 2.000 mg. Industrializados e embutidos são os maiores vilões.`);
      }
      if (days.length < 5) lines.push('Registre pelo menos 5 dias por semana: com 2 semanas de diário e pesagens, o app calcula o seu gasto real (adaptativo) e as metas ficam sob medida.');
    } else {
      lines.push('Nenhum dia registrado no diário nesta semana. Com o diário e as pesagens, o app aprende o seu gasto calórico real.');
    }
    const a = Health.analyze(db().health, c.list);
    if (a && a.energy) {
      const est = Math.round(a.energy.intake / 50) * 50;
      let logged = [];
      for (let i = 1; i <= 28; i++) { const v = loggedKcal(addDays(today, -i)); if (v != null && v >= 600) logged.push(v); }
      const avgLog = logged.length >= 7 ? logged.reduce((s, v) => s + v, 0) / logged.length : null;
      lines.push(`Pelo relógio e pela balança, nas últimas 4 semanas você comeu cerca de <b>${fmt(est)} kcal/dia</b>` +
        (avgLog ? `; o diário registrou ${fmt(avgLog)} kcal/dia.${est - avgLog > 300 ? ' A diferença sugere itens esquecidos no diário (óleo, molhos, bebidas e beliscos costumam escapar) ou um relógio otimista.' : ''}` : '.'));
    }
    if (c.tdee && c.tdee.all && c.tdee.all.adaptive) {
      const ad = c.tdee.all.adaptive;
      lines.push(`Gasto real calculado: <b>${fmt(ad.value)} kcal/dia</b> (você comeu em média ${fmt(ad.intake)} kcal e o peso ${ad.kgPerWeek < 0 ? 'caiu' : 'subiu'} ${fmt(Math.abs(ad.kgPerWeek), 2)} kg por semana).`);
    }
    return `<h2 class="section-title">Últimos 7 dias</h2><div class="card analysis-card">${lines.filter(Boolean).map((l) => `<p>${l}</p>`).join('')}${chartIntakeHTML(c)}</div>`;
  }

  function chartIntakeHTML(c) {
    const pts = [];
    for (let i = 13; i >= 0; i--) {
      const k = addDays(c.today, -i);
      const v = loggedKcal(k);
      if (v != null) pts.push({ t: Health.dateOf(k).getTime(), v });
    }
    if (pts.length < 2) return '';
    const def = { kind: 'bar', label: 'Calorias consumidas', unit: 'kcal', dec: 0, goalValue: c.targets ? c.targets.kcal : null };
    return `<div class="chart">${Health.chartHTML(pts, def, ($('#todayMain').clientWidth || 340) - 32)}</div><p class="muted small">Calorias consumidas nos últimos 14 dias${def.goalValue ? '; a linha é a meta' : ''}.</p>`;
  }

  /* =========================================================
   * DIÁRIO
   * ========================================================= */
  let diaryDay = null;

  function renderDiary() {
    if (!diaryDay) diaryDay = todayKey();
    const c = context();
    const T = c.targets;
    const k = diaryDay;
    const today = todayKey();
    const dd = Health.dateOf(k);
    const rel = k === today ? 'Hoje · ' : k === addDays(today, -1) ? 'Ontem · ' : '';
    const t = rel + dd.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#diaryTitle').textContent = t.charAt(0).toUpperCase() + t.slice(1);
    $('#diaryNext').disabled = k >= today;

    const list = db().diary[k] || [];
    const tot = dayTotals(k);
    const out = [];
    out.push(`<div class="card diary-sum">
      <div class="row between"><div><div class="muted small">Consumido</div><div class="big-num">${fmt(tot.kcal || 0)} <small>kcal</small></div></div>
      ${T ? `<div class="right"><div class="muted small">${(T.kcal - (tot.kcal || 0)) >= 0 ? 'Restam' : 'Acima'}</div><div class="big-num">${fmt(Math.abs(T.kcal - (tot.kcal || 0)))} <small>kcal</small></div></div>` : ''}</div>
      ${T ? bar(tot.kcal || 0, T.kcal, { tol: 1.08 }) : ''}
      <div class="macro-mini">
        <span>P <b>${fmt(tot.p || 0)}</b>${T ? `/${fmt(T.p)}` : ''} g</span>
        <span>C <b>${fmt(tot.c || 0)}</b>${T ? `/${fmt(T.c)}` : ''} g</span>
        <span>G <b>${fmt(tot.f || 0)}</b>${T ? `/${fmt(T.f)}` : ''} g</span>
        <span>Fibras <b>${fmt(tot.fib || 0)}</b>${T ? `/${fmt(T.fib)}` : ''} g</span>
      </div>
    </div>`);

    for (const m of MEALS) {
      const items = list.filter((e) => e.m === m.k);
      const mk = items.reduce((s, e) => s + (entryNutrients(e).kcal || 0), 0);
      const menu = (db().plan.menu || {})[m.k] || [];
      const rows = items.map((e) => {
        const f = Foods.get(e.f);
        const n = entryNutrients(e);
        return `<button class="food-row" data-entry="${esc(e.id)}"><span class="fname">${esc(f ? f.name : 'Alimento removido')}${f && f.brand ? ` <span class="muted">· ${esc(f.brand)}</span>` : ''}</span><span class="fqty muted">${esc(qtyText(e))}</span><span class="fkcal">${fmt(n.kcal || 0)}</span></button>`;
      }).join('');
      out.push(`<div class="card meal">
        <div class="meal-head"><h3>${m.label}</h3><span class="muted">${items.length ? fmt(mk) + ' kcal' : ''}</span></div>
        ${rows}
        <div class="meal-foot">
          <button class="btn ghost small" data-act="add" data-meal="${m.k}">+ Adicionar</button>
          ${menu.length && !items.length ? `<button class="btn secondary small" data-act="menu" data-meal="${m.k}">Usar cardápio (${menu.length} ${menu.length === 1 ? 'item' : 'itens'} · ${fmt(menu.reduce((s, e) => s + (entryNutrients(e).kcal || 0), 0))} kcal)</button>` : ''}
          ${items.length ? `<button class="btn ghost small" data-act="savemenu" data-meal="${m.k}" title="Guarda estes itens como o cardápio planejado desta refeição">Salvar como cardápio</button>` : ''}
        </div>
      </div>`);
    }

    if (!list.length) {
      const prev = addDays(k, -1);
      if ((db().diary[prev] || []).length) out.push(`<button class="btn ghost" data-act="copy">Copiar tudo de ontem</button>`);
    }

    // Água
    const water = (db().water || {})[k] || 0;
    const wt = T ? T.water : 2000;
    out.push(`<div class="card water">
      <div class="row between"><h3>Água</h3><span><b>${fmt(water / 1000, 2)}</b> / ${fmt(wt / 1000, 1)} L</span></div>
      ${bar(water, wt)}
      <div class="row gap"><button class="btn ghost small" data-act="water" data-ml="-250">−</button><button class="btn secondary small" data-act="water" data-ml="250">+ 1 copo (250 ml)</button><button class="btn ghost small" data-act="water" data-ml="500">+ 500 ml</button></div>
    </div>`);

    // Nutrientes
    out.push(nutrientsHTML(tot, c));
    $('#diaryMain').innerHTML = out.join('');
  }

  function qtyText(e) {
    if (!e.u || e.u === 'g') return `${fmt(e.g)} g`;
    return `${fmt(e.q, e.q % 1 ? 1 : 0)} ${e.u} · ${fmt(e.g)} g`;
  }

  function nutrientsHTML(tot, c) {
    const T = c.targets;
    const male = c.male;
    const age = c.age || 30;
    const rows = Foods.NUTRIENTS.filter((n) => !['kcal', 'p', 'c', 'f', 'fib'].includes(n.k)).map((n) => {
      const v = tot[n.k] || 0;
      let target = n.rda ? n.rda(male, age) : null;
      let max = n.type === 'max';
      if (n.k === 'sat' && T) { target = T.sat; max = true; }
      const pct = target ? Math.round((v / target) * 100) : null;
      return `<div class="nut"><span>${n.label}</span><span class="nut-v">${fmt(v, v < 10 ? n.dec : 0)} ${n.unit}${pct != null ? ` <small class="${max ? (pct > 100 ? 'warn-t' : '') : pct >= 100 ? 'ok-t' : ''}">${max ? 'limite ' : ''}${pct}%</small>` : ''}</span>${target ? bar(v, target, { max }) : ''}</div>`;
    }).join('');
    return `<details class="card nutrients"${tot._n ? ' open' : ''}><summary><b>Vitaminas, minerais e gorduras</b></summary>
      <p class="muted small">Porcentagem da recomendação diária (DRI/IOM para a sua idade e sexo). Para sódio e gordura saturada, é o limite. A tabela TACO não tem vitamina D, E, B12 nem folato; esses não aparecem.</p>
      ${rows}</details>`;
  }

  /* ---------- Ações do diário ---------- */
  function addEntries(k, entries) {
    const d = db();
    d.diary[k] = (d.diary[k] || []).concat(entries.map((e) => Object.assign({ id: uid() }, e)));
    entries.forEach((e) => { d.foods.usage[e.f] = (d.foods.usage[e.f] || 0) + 1; });
    App.save();
    syncFoods();
  }

  $('#diaryPrev').addEventListener('click', () => { diaryDay = addDays(diaryDay || todayKey(), -1); renderDiary(); });
  $('#diaryNext').addEventListener('click', () => { if (diaryDay < todayKey()) { diaryDay = addDays(diaryDay, 1); renderDiary(); } });
  $('#diaryTitle').addEventListener('click', () => { diaryDay = todayKey(); renderDiary(); });

  function onAction(e) {
    const g = e.target.closest('[data-goto]');
    if (g && g.closest('#todayMain, #diaryMain, #measuresMain')) { App.goto(g.dataset.goto); return; }
    const b = e.target.closest('[data-act], [data-entry]');
    if (!b) return;
    const k = b.closest('#todayMain') ? todayKey() : diaryDay || todayKey();
    if (b.dataset.entry) return openEntry(k, b.dataset.entry);
    const act = b.dataset.act;
    if (act === 'add') openFood({ day: k, meal: b.dataset.meal || mealNow() });
    else if (act === 'plan') openPlan();
    else if (act === 'backup') { $('#btnBackup').click(); refresh(); }
    else if (act === 'menu') {
      const menu = db().plan.menu[b.dataset.meal] || [];
      addEntries(k, menu.map((x) => ({ m: b.dataset.meal, f: x.f, g: x.g, q: x.q, u: x.u })));
      refresh();
      App.toast('Cardápio adicionado.');
    } else if (act === 'savemenu') {
      const items = (db().diary[k] || []).filter((x) => x.m === b.dataset.meal);
      db().plan.menu[b.dataset.meal] = items.map((x) => ({ f: x.f, g: x.g, q: x.q, u: x.u }));
      App.save();
      refresh();
      App.toast(`Cardápio de ${MEAL_BY[b.dataset.meal].label.toLowerCase()} salvo. Nos próximos dias, toque em "Usar cardápio".`);
    } else if (act === 'copy') {
      const prev = db().diary[addDays(k, -1)] || [];
      addEntries(k, prev.map((x) => ({ m: x.m, f: x.f, g: x.g, q: x.q, u: x.u })));
      refresh();
    } else if (act === 'water') {
      const w = db().water;
      w[k] = Math.max(0, (w[k] || 0) + Number(b.dataset.ml));
      App.save();
      renderDiary();
    }
  }
  $('#todayMain').addEventListener('click', onAction);
  $('#diaryMain').addEventListener('click', onAction);

  /* =========================================================
   * Diálogo de alimentos: busca, texto livre, quantidade
   * ========================================================= */
  let fs = null; // estado do diálogo

  const NUMW = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, meio: 0.5, meia: 0.5 };
  const UNITS = [
    // [regex, canônico, gramas padrão se o alimento não tiver essa porção]
    [/^(kg|quilos?)$/, 'kg'], [/^(g|gr|grs|gramas?)$/, 'g'], [/^(ml|mls)$/, 'ml'], [/^(l|litros?)$/, 'l'],
    [/^colher(es)? de sopa$/, 'colher de sopa', 15], [/^colher(es)? de cha$/, 'colher de chá', 5], [/^colher(es)?$/, 'colher de sopa', 15],
    [/^conchas?$/, 'concha', 86], [/^fatias?$/, 'fatia', 30], [/^(unidades?|un|und)$/, 'unidade', null], [/^xicaras?$/, 'xícara', 240],
    [/^copos?$/, 'copo', 200], [/^potes?$/, 'pote', 170], [/^files?$/, 'filé', 120], [/^bifes?$/, 'bife', 100], [/^pedacos?$/, 'pedaço', 100],
    [/^porc(ao|oes)$/, 'porção', null], [/^pegador(es)?$/, 'pegador', 110], [/^escumadeiras?$/, 'escumadeira', 80], [/^latas?$/, 'lata', 350],
    [/^bolas?$/, 'bola', 60], [/^folhas?$/, 'folha', 8], [/^gomos?$/, 'gomo', 60], [/^ramos?$/, 'ramo', 30], [/^punhados?$/, 'punhado', 30],
  ];
  const UNIT_RE = /^(\d+(?:[.,]\d+)?|\d+\/\d+|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|meio|meia)?\s*(kg|quilos?|g|gr|grs|gramas?|ml|mls|l|litros?|colher(?:es)? de sopa|colher(?:es)? de cha|colher(?:es)?|conchas?|fatias?|unidades?|und|un|xicaras?|copos?|potes?|files?|bifes?|pedacos?|porcao|porcoes|pegador(?:es)?|escumadeiras?|latas?|bolas?|folhas?|gomos?|ramos?|punhados?)?(?=\s|$)\s*(?:de\s+|d[oa]s?\s+)?(.*)$/;

  function parseQty(s) {
    if (s == null || s === '') return null;
    if (NUMW[s] != null) return NUMW[s];
    if (s.includes('/')) { const [a, b] = s.split('/').map(Number); return b ? a / b : null; }
    return num(s);
  }

  // "1 ovo, 100 g de arroz e 2 colheres de feijão" → itens com alimento e gramas.
  function parseQuick(text) {
    const segs = Foods.norm(text).split(/\s*(?:,|;|\n|\+|\se\s)\s*/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    for (const seg of segs) {
      const m = seg.match(UNIT_RE);
      if (!m) continue;
      const qty = parseQty(m[1]);
      const unitRaw = m[2] || '';
      const what = (m[3] || '').trim();
      if (!what) continue;
      const food = Foods.search(what, 1)[0] || null;
      const item = { raw: seg, what, food, q: qty || 1, u: 'g', g: 100 };
      if (!food) { out.push(item); continue; }
      const ports = food.portions || [];
      const unit = UNITS.find(([re]) => re.test(unitRaw));
      if (unit && ['kg', 'g', 'ml', 'l'].includes(unit[1])) {
        const mult = unit[1] === 'kg' || unit[1] === 'l' ? 1000 : 1;
        item.g = (qty || 1) * mult; item.q = item.g; item.u = 'g';
      } else if (unit) {
        const canon = Foods.norm(unit[1]);
        const p = ports.find((x) => Foods.norm(x.label).startsWith(canon)) ||
          (canon === 'unidade' || canon === 'porcao' ? ports[0] : null);
        const g = p ? p.g : unit[2] || (ports[0] ? ports[0].g : 100);
        item.q = qty || 1; item.u = p ? p.label : unit[1]; item.g = item.q * g;
      } else if (qty != null && qty >= 10) {
        item.g = qty; item.q = qty; item.u = 'g';
      } else if (ports[0]) {
        item.q = qty || 1; item.u = ports[0].label; item.g = item.q * ports[0].g;
      } else {
        item.q = (qty || 1) * 100; item.g = item.q; item.u = 'g';
      }
      item.g = Math.round(item.g * 10) / 10;
      out.push(item);
    }
    return out;
  }

  function openFood(opts) {
    syncFoods();
    fs = { day: opts.day, meal: opts.meal, entry: null, food: null, online: null, parsed: [] };
    $('#foodTitle').textContent = 'Adicionar · ' + MEAL_BY[fs.meal].label;
    $('#foodQuery').value = '';
    showPane('search');
    renderFoodResults();
    $('#foodDialog').showModal();
    setTimeout(() => $('#foodQuery').focus(), 50);
  }

  function openEntry(day, id) {
    syncFoods();
    const e = (db().diary[day] || []).find((x) => x.id === id);
    if (!e) return;
    const food = Foods.get(e.f);
    if (!food) {
      if (confirm('Este alimento não existe mais. Remover do diário?')) { removeEntry(day, id); refresh(); }
      return;
    }
    fs = { day, meal: e.m, entry: e, food, parsed: [] };
    $('#foodTitle').textContent = 'Editar · ' + MEAL_BY[e.m].label;
    openAmount(food, e);
    $('#foodDialog').showModal();
  }

  function removeEntry(day, id) {
    db().diary[day] = (db().diary[day] || []).filter((x) => x.id !== id);
    if (!db().diary[day].length) delete db().diary[day];
    App.save();
  }

  function showPane(p) {
    $('#foodSearchPane').hidden = p !== 'search';
    $('#foodAmountPane').hidden = p !== 'amount';
    $('#foodCustomPane').hidden = p !== 'custom';
    $('#foodAiPane').hidden = p !== 'ai';
  }

  function foodLine(f, extra) {
    const n = f.n || {};
    const p0 = (f.portions || [])[0];
    const per = p0 ? `${p0.label} (${fmt(p0.g)} g) = ${fmt(((n.kcal || 0) * p0.g) / 100)} kcal` : `100 g = ${fmt(n.kcal || 0)} kcal`;
    const tag = f.ai ? '<span class="tag warn">IA</span> ' : f.src === 'user' ? '<span class="tag ok">seu</span> ' : f.src === 'off' ? '<span class="tag warn">produto</span> ' : '';
    return `<button class="food-pick" data-food="${esc(f.id)}"${extra || ''}><span class="fname">${tag}${esc(f.name)}${f.brand ? ` <span class="muted">· ${esc(f.brand)}</span>` : ''}</span><span class="muted small">${esc(per)} · P ${fmt(n.p || 0, 1)} · C ${fmt(n.c || 0, 1)} · G ${fmt(n.f || 0, 1)} (por 100 g)</span></button>`;
  }

  function renderFoodResults() {
    const q = $('#foodQuery').value.trim();
    const out = [];
    fs.parsed = [];
    // Texto livre com quantidades: mostra o que foi entendido.
    const nq = Foods.norm(q);
    const looksQuick = q && (/[,;+\n]|\se\s/.test(nq) || /^(\d|um |uma |dois |duas |tres |meio |meia )/.test(nq));
    if (looksQuick) {
      fs.parsed = parseQuick(q);
      if (fs.parsed.length) {
        const ok = fs.parsed.filter((x) => x.food);
        const kc = ok.reduce((s, x) => s + ((x.food.n.kcal || 0) * x.g) / 100, 0);
        out.push(`<div class="quick card">
          <div class="muted small">Entendi assim (toque num item para ajustar):</div>
          ${fs.parsed.map((x, i) => x.food
            ? `<button class="quick-row" data-quick="${i}"><span>${esc(x.u === 'g' ? fmt(x.g) + ' g' : fmt(x.q, x.q % 1 ? 1 : 0) + ' ' + x.u + ' (' + fmt(x.g) + ' g)')} · <b>${esc(x.food.name)}</b></span><span>${fmt(((x.food.n.kcal || 0) * x.g) / 100)} kcal</span></button>`
            : `<div class="quick-row bad-t">Não achei "${esc(x.what)}". Tente outro nome.</div>`).join('')}
          ${ok.length ? `<button class="btn primary" data-act="quickadd">Adicionar ${ok.length === 1 ? '' : 'os ' + ok.length + ' '}em ${esc(MEAL_BY[fs.meal].label.toLowerCase())} · ${fmt(kc)} kcal</button>` : ''}
        </div>`);
      }
    }
    if (fs.online) {
      out.push(`<div class="list-group">Produtos (Open Food Facts)</div>`);
      out.push(fs.online.length ? fs.online.map((f) => foodLine(f, ' data-online="1"')).join('') : '<p class="muted small">Nenhum produto encontrado.</p>');
    }
    const term = looksQuick && fs.parsed.length === 1 ? fs.parsed[0].what : looksQuick ? '' : q;
    if (!looksQuick || fs.parsed.length === 1) {
      const res = Foods.search(term, 40);
      if (!q && res.length) out.push('<div class="list-group">Mais usados</div>');
      else if (q && res.length) out.push('<div class="list-group">Alimentos</div>');
      out.push(res.map((f) => foodLine(f)).join(''));
      if (q && !res.length && !fs.online) out.push('<p class="muted small">Nada na tabela TACO com esse nome. Busque um produto de marca abaixo ou crie o alimento.</p>');
      if (!q && !res.length) out.push('<p class="muted small">Digite o nome do alimento — ou escreva tudo de uma vez, como <i>1 ovo, 100 g de arroz, 100 g de patinho</i>.</p>');
    }
    $('#foodResults').innerHTML = out.join('');
  }

  let qTimer = null;
  $('#foodQuery').addEventListener('input', () => {
    clearTimeout(qTimer);
    if (fs) fs.online = null;
    qTimer = setTimeout(renderFoodResults, 120);
  });
  $('#foodQuery').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(qTimer); renderFoodResults(); }
  });

  $('#foodResults').addEventListener('click', (e) => {
    const qa = e.target.closest('[data-act="quickadd"]');
    if (qa) {
      const ok = fs.parsed.filter((x) => x.food);
      ok.forEach((x) => persistFood(x.food));
      addEntries(fs.day, ok.map((x) => ({ m: fs.meal, f: x.food.id, g: x.g, q: x.q, u: x.u })));
      $('#foodDialog').close();
      refresh();
      App.toast(`${ok.length === 1 ? '1 item adicionado' : ok.length + ' itens adicionados'}.`);
      return;
    }
    const qr = e.target.closest('[data-quick]');
    if (qr) {
      const x = fs.parsed[Number(qr.dataset.quick)];
      fs.quickIndex = Number(qr.dataset.quick);
      openAmount(x.food, { g: x.g, q: x.q, u: x.u, m: fs.meal });
      return;
    }
    const b = e.target.closest('[data-food]');
    if (!b) return;
    fs.quickIndex = null;
    const f = b.dataset.online ? fs.online.find((x) => x.id === b.dataset.food) : Foods.get(b.dataset.food);
    if (f) openAmount(f, null);
  });

  // Produtos da internet passam a ser alimentos guardados (funcionam sem internet depois).
  function persistFood(f) {
    if (f.src !== 'off') return;
    const c = db().foods.custom;
    if (!c.some((x) => x.id === f.id)) { c.push({ id: f.id, name: f.name, brand: f.brand, n: f.n, portions: f.portions, src: 'off', code: f.code }); App.save(); syncFoods(); }
  }

  $('#foodOnline').addEventListener('click', async () => {
    const q = $('#foodQuery').value.trim();
    if (!q) { App.toast('Digite o nome ou o código de barras do produto.'); return; }
    if (!navigator.onLine) { App.toast('Sem internet agora.'); return; }
    const btn = $('#foodOnline');
    btn.disabled = true; btn.textContent = 'Buscando…';
    try {
      if (/^\d{8,14}$/.test(q)) {
        const p = await Foods.byBarcode(q);
        fs.online = p ? [p] : [];
      } else fs.online = await Foods.searchOnline(q);
      renderFoodResults();
    } catch (err) {
      App.toast('Não foi possível buscar: ' + (err && err.message ? err.message : err));
    } finally {
      btn.disabled = false; btn.textContent = 'Buscar produto de marca (internet)';
    }
  });

  /* ---------- Quantidade ---------- */
  function openAmount(food, entry) {
    fs.food = food;
    showPane('amount');
    const ports = food.portions || [];
    const sel = $('#amtUnit');
    sel.innerHTML = `<option value="g">gramas (ou ml)</option>` + ports.map((p, i) => `<option value="${i}">${esc(p.label)} (${fmt(p.g)} g)</option>`).join('');
    let unit = 'g', qty = 100;
    if (entry) {
      const pi = ports.findIndex((p) => p.label === entry.u);
      if (pi >= 0) { unit = String(pi); qty = entry.q; } else { unit = 'g'; qty = entry.g; }
    } else if (ports.length) { unit = '0'; qty = 1; }
    sel.value = unit;
    $('#amtQty').value = String(qty).replace('.', ',');
    $('#amtMeal').innerHTML = MEALS.map((m) => `<option value="${m.k}">${m.label}</option>`).join('');
    $('#amtMeal').value = (entry && entry.m) || fs.meal;
    $('#amtName').innerHTML = `<b>${esc(food.name)}</b>${food.brand ? ` <span class="muted">· ${esc(food.brand)}</span>` : ''}<div class="muted small">${food.src === 'taco' ? 'Tabela TACO (Unicamp)' + (food.cat ? ' · ' + esc(food.cat) : '') : food.src === 'off' ? 'Open Food Facts' : food.ai ? 'Estimado por IA' : 'Criado por você'}</div>`;
    const editing = !!fs.entry && fs.quickIndex == null;
    $('#amtSave').textContent = fs.quickIndex != null ? 'Atualizar item' : editing ? 'Salvar' : 'Adicionar';
    $('#amtDelete').hidden = !editing;
    $('#amtBack').hidden = editing;
    $('#amtDeleteFood').hidden = !(food.src === 'user' || food.src === 'off');
    amtPreview();
  }

  function amtGrams() {
    const q = num($('#amtQty').value);
    if (!(q > 0)) return null;
    const u = $('#amtUnit').value;
    if (u === 'g') return { g: q, q, u: 'g' };
    const p = fs.food.portions[Number(u)];
    return { g: Math.round(q * p.g * 10) / 10, q, u: p.label };
  }

  function amtPreview() {
    const a = amtGrams();
    if (!a) { $('#amtPreview').innerHTML = '<p class="muted small">Informe a quantidade.</p>'; return; }
    const n = Foods.scale(fs.food, a.g);
    $('#amtPreview').innerHTML = `<div class="amt-kcal"><b>${fmt(n.kcal || 0)}</b> kcal <span class="muted">· ${fmt(a.g)} g</span></div>
      <div class="macro-mini"><span>Proteína <b>${fmt(n.p || 0, 1)}</b> g</span><span>Carboidrato <b>${fmt(n.c || 0, 1)}</b> g</span><span>Gordura <b>${fmt(n.f || 0, 1)}</b> g</span><span>Fibras <b>${fmt(n.fib || 0, 1)}</b> g</span></div>`;
  }
  $('#amtQty').addEventListener('input', amtPreview);
  $('#amtUnit').addEventListener('change', () => {
    // Ao trocar de medida, ajusta a quantidade para um valor razoável.
    const u = $('#amtUnit').value;
    $('#amtQty').value = u === 'g' ? '100' : '1';
    amtPreview();
  });
  $('#amtBack').addEventListener('click', () => { showPane('search'); renderFoodResults(); });
  $('#amtSave').addEventListener('click', () => {
    const a = amtGrams();
    if (!a) { App.toast('Informe a quantidade.'); return; }
    const meal = $('#amtMeal').value;
    if (fs.quickIndex != null) {
      // Ajuste de um item do texto livre: volta para a lista.
      Object.assign(fs.parsed[fs.quickIndex], { g: a.g, q: a.q, u: a.u, food: fs.food });
      fs.meal = meal;
      showPane('search');
      const keep = fs.parsed;
      renderFoodResults();
      if (keep.length) { fs.parsed = keep; rerenderParsed(); }
      return;
    }
    persistFood(fs.food);
    if (fs.entry && !$('#amtDelete').hidden) {
      Object.assign(fs.entry, { g: a.g, q: a.q, u: a.u, m: meal });
      App.save();
    } else {
      addEntries(fs.day, [{ m: meal, f: fs.food.id, g: a.g, q: a.q, u: a.u }]);
    }
    $('#foodDialog').close();
    refresh();
  });
  $('#amtDelete').addEventListener('click', () => {
    if (!fs.entry) return;
    removeEntry(fs.day, fs.entry.id);
    $('#foodDialog').close();
    refresh();
  });
  $('#amtDeleteFood').addEventListener('click', () => {
    const f = fs.food;
    if (!f || !confirm(`Apagar "${f.name}" da sua lista de alimentos? O que já está no diário com ele vai perder os valores.`)) return;
    db().foods.custom = db().foods.custom.filter((x) => x.id !== f.id);
    App.save();
    syncFoods();
    showPane('search');
    renderFoodResults();
  });

  // Mantém os ajustes feitos em itens do texto livre ao voltar para a lista.
  function rerenderParsed() {
    const box = $('#foodResults .quick');
    if (!box) return;
    const ok = fs.parsed.filter((x) => x.food);
    const kc = ok.reduce((s, x) => s + ((x.food.n.kcal || 0) * x.g) / 100, 0);
    box.querySelectorAll('[data-quick]').forEach((b) => {
      const x = fs.parsed[Number(b.dataset.quick)];
      b.innerHTML = `<span>${esc(x.u === 'g' ? fmt(x.g) + ' g' : fmt(x.q, x.q % 1 ? 1 : 0) + ' ' + x.u + ' (' + fmt(x.g) + ' g)')} · <b>${esc(x.food.name)}</b></span><span>${fmt(((x.food.n.kcal || 0) * x.g) / 100)} kcal</span>`;
    });
    const add = box.querySelector('[data-act="quickadd"]');
    if (add) add.textContent = `Adicionar ${ok.length === 1 ? '' : 'os ' + ok.length + ' '}em ${MEAL_BY[fs.meal].label.toLowerCase()} · ${fmt(kc)} kcal`;
  }
  // Ao digitar de novo, o texto é reinterpretado do zero.
  $('#foodQuery').addEventListener('input', () => { if (fs) fs.quickIndex = null; });

  /* ---------- Alimento próprio ---------- */
  function openCustom(opts = {}) {
    const f = $('#customForm');
    f.reset();
    f.name.value = opts.name != null ? opts.name : $('#foodQuery').value.trim();
    f.portion.value = '100';
    f.code.value = opts.code || '';
    $('#customHint').innerHTML = opts.hint || (Native.isApp ? 'Fotografe a tabela da embalagem ou copie os números à mão.' : 'Copie da tabela nutricional da embalagem.');
    $('#customWarn').hidden = true;
    showPane('custom');
  }
  $('#foodCustomBtn').addEventListener('click', () => openCustom());
  $('#customBack').addEventListener('click', () => showPane('search'));

  /* ---------- Câmera (só no app Android) ---------- */
  if (Native.isApp) document.querySelectorAll('.app-only').forEach((el) => { el.hidden = false; });

  const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };

  // Lê a foto da tabela e preenche o formulário (por porção, como na embalagem).
  async function photoToForm() {
    const btn = $('#customPhoto');
    const old = btn.textContent;
    busy(btn, true, 'Lendo a tabela…');
    try {
      const ocr = await Native.scan.label();
      const r = Label.parse(ocr);
      const f = $('#customForm');
      const usePortion = r.portion && Object.keys(r.perPortion).length;
      const vals = usePortion ? r.perPortion : r.per100;
      f.portion.value = String(usePortion ? r.portion : 100).replace('.', ',');
      if (usePortion && r.portionName) f.portionName.value = r.portionName;
      for (const k of ['kcal', 'p', 'c', 'f', 'sat', 'fib', 'na']) f[k].value = vals[k] != null ? String(vals[k]).replace('.', ',') : '';
      const warn = $('#customWarn');
      const msgs = r.found
        ? [`Li ${r.found} ${r.found === 1 ? 'valor' : 'valores'} da tabela${usePortion ? ` (porção de ${fmt(r.portion, r.portion % 1 ? 1 : 0)} g)` : ' (por 100 g)'}. <b>Confira os números</b> com a embalagem antes de salvar.`].concat(r.warnings)
        : r.warnings;
      warn.innerHTML = msgs.map((m) => `<div>${m}</div>`).join('');
      warn.hidden = false;
      warn.classList.toggle('warn', !r.found || r.warnings.length > 0);
      if (!f.name.value) f.name.focus();
      App.log('Tabela lida: ' + JSON.stringify({ portion: r.portion, perPortion: r.perPortion, per100: r.per100 }));
    } catch (e) {
      if (!Native.isCancel(e)) App.toast('Não foi possível ler a foto: ' + (e && e.message ? e.message : e));
    } finally {
      busy(btn, false, old);
    }
  }
  $('#customPhoto').addEventListener('click', photoToForm);
  $('#foodLabel').addEventListener('click', () => { openCustom(); photoToForm(); });

  // Código de barras: alimento já salvo → Open Food Facts → foto da tabela.
  $('#foodBarcode').addEventListener('click', async () => {
    const btn = $('#foodBarcode');
    let code;
    try { code = await Native.scan.barcode(); } catch (e) {
      if (!Native.isCancel(e)) App.toast('Não foi possível ler o código: ' + (e && e.message ? e.message : e));
      return;
    }
    const mine = db().foods.custom.find((x) => x.code === code);
    if (mine) { fs.quickIndex = null; openAmount(Foods.get(mine.id), null); return; }
    let p = null;
    if (navigator.onLine) {
      busy(btn, true, 'Buscando…');
      try { p = await Foods.byBarcode(code); } catch (e) { /* segue para a foto */ }
      busy(btn, false, '📷 Código de barras');
    }
    if (p) { fs.quickIndex = null; openAmount(p, null); return; }
    openCustom({
      code, name: '',
      hint: `Código ${esc(code)} ${navigator.onLine ? 'não está na Open Food Facts' : 'não pôde ser buscado (sem internet)'}. Fotografe a tabela nutricional; da próxima vez, o código de barras já traz este alimento.`,
    });
  });
  $('#customForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const portion = num(f.portion.value) || 100;
    const per = 100 / portion;
    const n = {};
    [['kcal', 'kcal'], ['p', 'p'], ['c', 'c'], ['f', 'f'], ['fib', 'fib'], ['sat', 'sat'], ['na', 'na']].forEach(([k, field]) => {
      const v = num(f[field].value);
      if (Number.isFinite(v) && f[field].value !== '') n[k] = Math.round(v * per * 100) / 100;
    });
    if (!f.name.value.trim() || n.kcal == null) { App.toast('Informe pelo menos o nome e as calorias.'); return; }
    const food = {
      id: 'u' + uid(), name: f.name.value.trim(), src: 'user', n,
      portions: portion !== 100 ? [{ label: f.portionName.value.trim() || 'porção', g: portion }] : [],
    };
    if (f.code.value) food.code = f.code.value;
    db().foods.custom.push(food);
    App.save();
    syncFoods();
    openAmount(Foods.get(food.id), null);
  });

  // Refeições estimadas pela IA (js/ai-ui.js): cada prato vira um alimento seu,
  // para repetir depois pela busca sem precisar da internet.
  App.food = {
    meal: () => fs.meal,
    showPane,
    addEstimated(meal, dishes) {
      const custom = db().foods.custom;
      const entries = dishes.map((d) => {
        const same = custom.find((x) => x.ai && x.name === d.name && JSON.stringify(x.n) === JSON.stringify(d.n) && x.portions[0] && x.portions[0].g === d.g);
        const food = same || { id: 'u' + uid(), name: d.name, src: 'user', ai: true, n: d.n, portions: [{ label: 'porção', g: d.g }] };
        if (!same) custom.push(food);
        return { m: meal, f: food.id, g: d.g, q: 1, u: 'porção' };
      });
      addEntries(fs.day, entries);
      $('#foodDialog').close();
      refresh();
      App.toast(`Adicionado em ${MEAL_BY[meal].label.toLowerCase()}. Para repetir, é só buscar pelo nome.`);
    },
  };

  $('#foodClose').addEventListener('click', () => $('#foodDialog').close());
  $('#foodDialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  /* =========================================================
   * PLANO (diálogo)
   * ========================================================= */
  function openPlan() {
    const c = context();
    const p = db().plan;
    const f = $('#planForm');
    f.goal.innerHTML = Object.entries(Plan.GOALS).map(([k, g]) => `<option value="${k}">${g.label}</option>`).join('');
    f.goal.value = p.goal || (Number(p.targetWeight) && c.weight && Number(p.targetWeight) < c.weight - 1 ? 'lose' : Number(p.targetWeight) > (c.weight || 0) + 1 ? 'gain' : 'lose');
    f.targetWeight.value = p.targetWeight || '';
    f.activity.innerHTML = Plan.ACTIVITY.map((a) => `<option value="${a.v}">${a.label}</option>`).join('');
    f.activity.value = String(p.activity || 1.375);
    f.protein.value = String(p.protein || 1.8);
    f.fatPct.value = String(p.fatPct || 27);
    f.tdeeManual.value = p.tdeeManual || '';
    f.water.value = p.water || '';
    fillRates(f, p.rate);
    planSuggest(c);
    planPreview();
    $('#planDialog').showModal();
  }
  function fillRates(f, cur) {
    const g = Plan.GOALS[f.goal.value];
    f.rate.innerHTML = g.rates.map((r) => `<option value="${r}">${r ? (f.goal.value === 'gain' ? '+' : '−') + fmt(r, 2) + ' kg por semana' : 'Manter o peso'}</option>`).join('');
    f.rate.value = String(g.rates.includes(Number(cur)) ? Number(cur) : g.rate);
    f.rate.closest('label').hidden = f.goal.value === 'maintain';
  }
  function planSuggest(c) {
    const r = c.rImp;
    const el = $('#planSuggest');
    if (!r || !r.complete) { el.innerHTML = ''; return; }
    const [lo, hi] = Body.fatIdeal(r.male, r.age);
    const wAt = (fat) => r.leanMass / (1 - fat / 100);
    const [, f1] = [0, r.fatBands[1]];
    const opts = [];
    if (r.fat > f1) opts.push(`<button type="button" class="chip" data-w="${fmt(wAt(f1 - 1), 1)}">Saudável: ${fmt(wAt(f1 - 1), 1)} kg (${f1 - 1}% de gordura)</button>`);
    if (r.fat > hi) opts.push(`<button type="button" class="chip" data-w="${fmt(wAt(hi), 1)}">Atlético: ${fmt(wAt(hi), 1)} kg (${hi}% de gordura)</button>`);
    if (r.fat > lo + 1) opts.push(`<button type="button" class="chip" data-w="${fmt(wAt(lo + 1), 1)}">Definido: ${fmt(wAt(lo + 1), 1)} kg (${lo + 1}% de gordura)</button>`);
    el.innerHTML = opts.length ? `<span class="muted small">Sugestões mantendo sua massa magra atual (${fmt(r.leanMass, 1)} kg):</span><div class="chips">${opts.join('')}</div>` : '<span class="muted small">Sua gordura já está na faixa de atleta; considere ganhar massa muscular.</span>';
  }
  $('#planSuggest').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    $('#planForm').targetWeight.value = b.dataset.w;
    planPreview();
  });
  function readPlanForm() {
    const f = $('#planForm');
    return Object.assign({}, db().plan, {
      goal: f.goal.value,
      targetWeight: num(f.targetWeight.value) || '',
      rate: f.goal.value === 'maintain' ? 0 : num(f.rate.value),
      activity: num(f.activity.value),
      protein: num(f.protein.value),
      fatPct: num(f.fatPct.value),
      tdeeManual: num(f.tdeeManual.value) || '',
      water: num(f.water.value) || 0,
    });
  }
  function planPreview() {
    const c = context();
    const p = readPlanForm();
    const tdee = Plan.tdee({ plan: p, today: c.today, addDays, bmr: c.bmr, health: db().health, measurements: c.list, diaryKcal: loggedKcal });
    const T = c.weight ? Plan.targets({ plan: p, tdee: tdee && tdee.value, bmr: c.bmr, weight: c.weight, height: c.height, male: c.male, age: c.age }) : null;
    const el = $('#planPreview');
    if (!T) { el.innerHTML = '<p class="muted small">Faça uma pesagem e preencha o perfil para ver as metas.</p>'; return; }
    const all = tdee.all;
    const srcs = [
      all.adaptive ? `diário + balança: <b>${fmt(all.adaptive.value)}</b>` : all.adaptiveLow ? `diário + balança: ${fmt(all.adaptiveLow.value)} (baixo demais; o diário parece incompleto, então não foi usado)` : 'diário + balança: precisa de 2 semanas de registros',
      all.garmin ? `relógio: <b>${fmt(all.garmin.value)}</b>` : 'relógio: sem dados recentes',
      all.estimate ? `estimativa: <b>${fmt(all.estimate.value)}</b>` : '',
    ].filter(Boolean).join(' · ');
    const proj = Plan.projection({ plan: p, weight: c.weight, plannedKgPerWeek: Math.abs(T.kgPerWeek) });
    el.innerHTML = `<div class="plan-out">
      <div><span class="muted small">Calorias por dia</span><b>${fmt(T.kcal)} kcal</b></div>
      <div><span class="muted small">Proteína</span><b>${fmt(T.p)} g</b></div>
      <div><span class="muted small">Carboidrato</span><b>${fmt(T.c)} g</b></div>
      <div><span class="muted small">Gordura</span><b>${fmt(T.f)} g</b></div>
    </div>
    <p class="muted small">Gasto usado: <b>${fmt(tdee.value)} kcal</b> (${esc(tdee.label)}). Fontes: ${srcs}.</p>
    ${T.note ? `<p class="small warn-t">${esc(T.note)}</p>` : ''}
    ${proj && !proj.done && proj.plannedWeeks ? `<p class="small">Chegando a ${fmt(proj.target, 1)} kg em cerca de <b>${weeksText(proj.plannedWeeks)}</b> (${dateIn(proj.plannedWeeks)}).</p>` : ''}`;
  }
  $('#planForm').addEventListener('input', (e) => {
    if (e.target.name === 'goal') fillRates($('#planForm'), null);
    planPreview();
  });
  $('#planForm').addEventListener('change', (e) => {
    if (e.target.name === 'goal') { fillRates($('#planForm'), null); planPreview(); }
  });
  $('#planForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const old = db().plan;
    const p = readPlanForm();
    const c = context();
    if (!old.startTs || old.goal !== p.goal || Number(old.targetWeight) !== Number(p.targetWeight)) {
      p.startTs = Date.now();
      p.startWeight = c.weight ? Math.round(c.weight * 10) / 10 : '';
    }
    db().plan = p;
    App.save();
    $('#planDialog').close();
    App.renderLatest();
    App.toast('Plano salvo.');
  });
  $('#planClose').addEventListener('click', () => $('#planDialog').close());
  $('#planDialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  /* =========================================================
   * MEDIDAS (fita métrica)
   * ========================================================= */
  let measureKey = 'waist';

  function buildMeasureForm() {
    const f = $('#measureForm');
    f.querySelector('.measure-fields').innerHTML = Plan.MEASURES.map((m) =>
      `<label>${m.label} (cm)<input name="${m.k}" type="number" inputmode="decimal" step="0.1" min="10" max="250" placeholder="${m.k === 'waist' ? 'Ex.: 88' : 'Opcional'}"><span class="muted small">${m.hint}</span></label>`).join('');
  }

  function renderMeasures() {
    const f = $('#measureForm');
    if (!f.date.value) f.date.value = todayKey();
    const d = db();
    const list = d.measures.slice().sort((a, b) => a.ts - b.ts);
    const out = [];
    const c = context();
    if (list.length) {
      // Resumo: último valor de cada medida e a variação.
      const tiles = Plan.MEASURES.map((m) => {
        const vals = list.filter((x) => Number(x[m.k]));
        if (!vals.length) return '';
        const lastV = vals[vals.length - 1];
        const first = vals[0];
        const prev = vals[vals.length - 2];
        const dPrev = prev ? lastV[m.k] - prev[m.k] : null;
        const dFirst = vals.length > 1 ? lastV[m.k] - first[m.k] : null;
        const s = (v) => (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '') + fmt(Math.abs(v), 1);
        return `<button class="metric ${measureKey === m.k ? 'sel' : ''}" data-measure="${m.k}"><div class="label">${m.label}</div><div class="value">${fmt(lastV[m.k], 1)}<small>cm</small></div><div class="sub">${dPrev != null ? `${s(dPrev)} desde a anterior` : new Date(lastV.ts).toLocaleDateString('pt-BR')}${dFirst != null && vals.length > 2 ? ` · ${s(dFirst)} no total` : ''}</div></button>`;
      }).join('');
      out.push(`<div class="metrics">${tiles}</div>`);

      // Índices
      const lastWith = (k) => list.filter((x) => Number(x[k])).pop();
      const lw = lastWith('waist'), lh = lastWith('hip'), ln = lastWith('neck');
      const idx = [];
      if (lw && c.height) {
        const whtr = lw.waist / c.height;
        idx.push(`<p>Cintura/altura: <b>${fmt(whtr, 2)}</b> <span class="tag ${whtr < 0.5 ? 'ok' : whtr < 0.6 ? 'warn' : 'bad'}">${whtr < 0.5 ? 'boa' : whtr < 0.6 ? 'atenção' : 'alta'}</span><br><span class="muted small">Mantenha a cintura abaixo da metade da altura (${fmt(c.height / 2, 0)} cm). Físico atlético costuma ficar abaixo de 0,45 (${fmt(c.height * 0.45, 0)} cm).</span></p>`);
      }
      if (lw && lh) {
        const whr = lw.waist / lh.hip;
        const lim = c.male ? 0.9 : 0.85;
        idx.push(`<p>Cintura/quadril: <b>${fmt(whr, 2)}</b> <span class="tag ${whr < lim ? 'ok' : 'warn'}">${whr < lim ? 'boa' : 'acima de ' + fmt(lim, 2)}</span></p>`);
      }
      if (lw && ln && c.height) {
        const nf = Plan.navyFat(c.male, c.height, lw.waist, ln.neck, lh && lh.hip);
        if (nf != null) {
          const sf = c.rImp && c.rImp.complete ? c.rImp.fat : null;
          idx.push(`<p>Gordura pela fita (método da Marinha dos EUA): <b>${fmt(nf, 1)}%</b>${sf != null ? ` · balança: ${fmt(sf, 1)}%` : ''}<br><span class="muted small">Outra estimativa, independente da bioimpedância. Se as duas andarem juntas ao longo das semanas, a tendência é confiável.${sf != null && Math.abs(nf - sf) > 4 ? ' A diferença entre elas está grande; se quiser alinhar, use a "Correção da gordura" no Perfil.' : ''}</span></p>`);
        }
      } else if (lw && !ln) {
        idx.push('<p class="muted small">Meça também o pescoço' + (c.male ? '' : ' e o quadril') + ' para ver a gordura pela fita, uma segunda opinião sobre a balança.</p>');
      }
      if (idx.length) out.push(`<div class="card analysis-card">${idx.join('')}</div>`);

      // Gráfico
      const pts = list.filter((x) => Number(x[measureKey])).map((x) => ({ t: x.ts, v: Number(x[measureKey]) }));
      const def = { kind: 'line', label: (Plan.MEASURES.find((m) => m.k === measureKey) || {}).label, unit: 'cm', dec: 1 };
      out.push(`<div class="card"><h2 class="card-title">${esc(def.label)} ao longo do tempo</h2><div class="chart">${Health.chartHTML(pts, def, ($('#measuresMain').clientWidth || 340) - 32)}</div></div>`);

      // Lista
      out.push('<h2 class="section-title">Registros</h2><div class="list">' + list.slice().reverse().map((x) => {
        const vals = Plan.MEASURES.filter((m) => Number(x[m.k])).map((m) => `${m.label.toLowerCase()} ${fmt(Number(x[m.k]), 1)}`).join(' · ');
        return `<button class="item" data-mid="${esc(x.id)}"><span class="w">${new Date(x.ts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })}</span><span class="d"></span><span class="meta">${esc(vals)}</span></button>`;
      }).join('') + '</div>');
    } else {
      out.push('<div class="card muted">Nenhuma medida ainda. Comece pela cintura: é o melhor indicador de gordura na barriga e entra na sua pontuação.</div>');
    }
    $('#measuresMain').innerHTML = out.join('');
  }

  $('#measuresMain').addEventListener('click', (e) => {
    const t = e.target.closest('[data-measure]');
    if (t) { measureKey = t.dataset.measure; renderMeasures(); return; }
    const it = e.target.closest('[data-mid]');
    if (it) {
      const x = db().measures.find((m) => m.id === it.dataset.mid);
      if (!x) return;
      if (confirm(`Apagar as medidas de ${new Date(x.ts).toLocaleDateString('pt-BR')}?`)) {
        db().measures = db().measures.filter((m) => m.id !== x.id);
        App.save();
        App.renderLatest();
      }
    }
  });

  $('#measureForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const rec = {};
    let any = false;
    for (const m of Plan.MEASURES) {
      const v = num(f[m.k].value);
      if (f[m.k].value !== '' && v >= 10 && v <= 250) { rec[m.k] = v; any = true; }
    }
    if (!any) { App.toast('Preencha pelo menos uma medida.'); return; }
    const day = f.date.value || todayKey();
    const isToday = day === todayKey();
    const ts = isToday ? Date.now() : Health.dateOf(day).getTime() + 12 * 3600000;
    // Mesmo dia: completa o registro existente em vez de duplicar.
    const same = db().measures.find((m) => keyOf(new Date(m.ts)) === day);
    if (same) Object.assign(same, rec);
    else db().measures.push(Object.assign({ id: uid(), ts }, rec));
    App.save();
    f.reset();
    f.date.value = todayKey();
    App.renderLatest();
    App.toast('Medidas salvas.');
  });

  /* =========================================================
   * Ciclo de vida
   * ========================================================= */
  function activeView() {
    const v = document.querySelector('.view.active');
    return v ? v.id.replace('view-', '') : '';
  }
  function refresh() {
    if (!App.db) return;
    const v = activeView();
    if (v === 'today') renderToday();
    else if (v === 'diary') renderDiary();
    else if (v === 'measures') renderMeasures();
  }

  // Para a planilha (js/sheets.js): metas atuais e totais de um dia.
  App.planSummary = () => { const c = context(); return { tdee: c.tdee, targets: c.targets, weight: c.weight }; };
  App.dayTotals = dayTotals;
  App.qtyText = (e) => (!e.u || e.u === 'g' ? `${fmt(e.g)} g` : `${fmt(e.q, e.q % 1 ? 1 : 0)} ${e.u}`);
  App.MEALS = MEALS;

  App.views.today = renderToday;
  App.views.diary = renderDiary;
  App.views.measures = renderMeasures;
  App.refresh = refresh;
  App.ready = () => {
    syncFoods();
    buildMeasureForm();
    refresh();
    let rt;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(refresh, 200); });
  };
})(window);
