/*
 * Aba Saúde: dados do relógio Garmin (passos, sono, frequência cardíaca, VFC,
 * estresse, Body Battery, atividades) cruzados com as pesagens da balança.
 */
(function (global) {
  'use strict';

  const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '--' : n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dateOf = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = dateOf(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

  function hm(sec) {
    if (sec == null) return '--';
    const m = Math.round(sec / 60);
    return `${Math.floor(m / 60)}h${pad(m % 60)}`;
  }

  /* ---------------- Índices disponíveis ---------------- */

  const intensity = (d) => (d.modMin != null || d.vigMin != null ? (d.modMin || 0) + 2 * (d.vigMin || 0) : null);

  const SERIES = {
    steps: {
      label: 'Passos', unit: '', dec: 0, kind: 'bar', get: (d) => (d.steps || null),
      goal: (days) => { const g = avg(days.map((d) => d.stepGoal).filter(Boolean)); return g || 8000; },
      info: 'Passos contados pelo relógio. Estudos com centenas de milhares de pessoas mostram que o risco de morte cai até cerca de 7 a 10 mil passos por dia; a linha tracejada é a sua meta do Garmin.',
    },
    sleep: {
      label: 'Sono', unit: 'h', dec: 1, kind: 'bar', get: (d) => (d.sleep ? d.sleep.total / 3600 : null), goal: () => 7,
      info: 'Horas dormidas (sono leve + profundo + REM), sem contar os despertares. Adultos precisam de pelo menos 7 horas por noite.',
    },
    sleepScore: {
      label: 'Nota do sono', unit: '', dec: 0, kind: 'line', max: 100, get: (d) => (d.sleep && d.sleep.score) || null,
      info: 'Pontuação de 0 a 100 do Garmin, que combina duração, fases do sono, despertares, estresse noturno e VFC. Acima de 80 é bom.',
    },
    restingHr: {
      label: 'FC de repouso', unit: 'bpm', dec: 0, kind: 'line', get: (d) => d.restingHr || null,
      info: 'Batimentos por minuto em repouso. Quanto melhor o condicionamento, mais baixa ela costuma ser. Uma subida de 5 bpm ou mais por vários dias pode indicar cansaço, estresse, álcool ou início de doença.',
    },
    hrv: {
      label: 'VFC noturna', unit: 'ms', dec: 0, kind: 'line', get: (d) => d.hrv || null,
      info: 'Variabilidade da frequência cardíaca durante o sono. É muito individual: compare com você mesmo. Valores acima do seu normal indicam boa recuperação; quedas seguidas indicam cansaço ou estresse.',
    },
    stress: {
      label: 'Estresse', unit: '', dec: 0, kind: 'line', max: 100, get: (d) => (d.stress != null ? d.stress : null),
      info: 'Média do dia na escala de 0 a 100 do Garmin, calculada pela VFC. 0–25 repouso, 26–50 baixo, 51–75 médio, 76–100 alto.',
    },
    bbHigh: {
      label: 'Body Battery máx.', unit: '', dec: 0, kind: 'line', max: 100, get: (d) => d.bbHigh || null,
      info: 'Energia máxima do dia (0 a 100), em geral ao acordar. Mostra o quanto você recarregou durante a noite. Acima de 75 é boa recuperação.',
    },
    kcalTotal: {
      label: 'Gasto calórico', unit: 'kcal', dec: 0, kind: 'bar', get: (d) => d.kcalTotal || null,
      info: 'Calorias totais gastas no dia, estimadas pelo Garmin: metabolismo em repouso + atividades. Relógios costumam errar 10% a 20% para mais ou para menos.',
    },
    intensity: {
      label: 'Min. de intensidade', unit: 'min', dec: 0, kind: 'bar', get: intensity,
      info: 'Minutos de atividade moderada + o dobro dos minutos vigorosos, como o Garmin conta. A OMS recomenda 150 por semana (cerca de 21 por dia).',
      goal: () => 150 / 7,
    },
    weight: {
      label: 'Peso (balança)', unit: 'kg', dec: 1, kind: 'line', get: () => null,
      info: 'Pesagens da balança, para comparar com sono, atividade e gasto calórico no mesmo período.',
    },
  };

  /* ---------------- Consultas ---------------- */

  function latestKey(store) {
    const keys = Object.keys(store.days).filter((k) => {
      const d = store.days[k];
      return d.steps || d.restingHr || d.sleep;
    }).sort();
    return keys[keys.length - 1] || null;
  }

  function window_(store, endKey, n, getter) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const d = store.days[addDays(endKey, -i)];
      const v = d ? getter(d) : null;
      if (v != null && Number.isFinite(v)) out.push(v);
    }
    return out;
  }

  // Inclinação (kg/dia) por mínimos quadrados.
  function slope(points) {
    if (points.length < 2) return null;
    const n = points.length;
    const mx = avg(points.map((p) => p.x)), my = avg(points.map((p) => p.y));
    let num = 0, den = 0;
    points.forEach((p) => { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; });
    return den ? num / den : null;
  }

  /**
   * Balanço energético: gasto médio do Garmin + variação do peso na balança
   * → estimativa de quanto se comeu por dia.
   */
  function energyBalance(store, measurements, endKey) {
    const DAYS = 28;
    const end = dateOf(endKey).getTime() + DAY;
    const start = end - DAYS * DAY;
    const ms = measurements.filter((m) => m.ts >= start && m.ts < end);
    if (ms.length < 3) return null;
    const spanDays = (ms[ms.length - 1].ts - ms[0].ts) / DAY;
    if (spanDays < 10) return null;
    const kcal = window_(store, endKey, DAYS, (d) => (d.steps ? d.kcalTotal : null));
    if (kcal.length < DAYS * 0.6) return null;
    const s = slope(ms.map((m) => ({ x: m.ts / DAY, y: m.weight })));
    if (s == null) return null;
    const burn = avg(kcal);
    const intake = burn + s * 7700; // ~7700 kcal por kg de gordura
    return { burn, intake, kgPerWeek: s * 7, days: DAYS, deficit: burn - intake };
  }

  /* ---------------- Análise ---------------- */

  function analyze(store, measurements) {
    const end = latestKey(store);
    if (!end) return null;
    const good = [], attention = [];
    const last7 = (g) => window_(store, end, 7, g);
    const base = (g) => {
      const out = [];
      for (let i = 7; i < 35; i++) {
        const d = store.days[addDays(end, -i)];
        const v = d ? g(d) : null;
        if (v != null) out.push(v);
      }
      return out;
    };

    // Passos
    const steps = last7((d) => d.steps || null);
    if (steps.length >= 4) {
      const a = avg(steps);
      const recent = [];
      for (let i = 0; i < 14; i++) { const d = store.days[addDays(end, -i)]; if (d) recent.push(d); }
      const goal = SERIES.steps.goal(recent);
      if (a >= goal) good.push(`Média de ${fmt(a)} passos por dia nesta semana, acima da sua meta de ${fmt(goal)}.`);
      else if (a < 5000) attention.push(`Média de só ${fmt(a)} passos por dia nesta semana. Abaixo de 5 mil é considerado sedentário; tente caminhadas curtas ao longo do dia.`);
      else attention.push(`Média de ${fmt(a)} passos por dia nesta semana, abaixo da sua meta de ${fmt(goal)}.`);
    }

    // Minutos de intensidade (OMS: 150/semana)
    const im = last7(intensity);
    if (im.length >= 5) {
      const week = im.reduce((s, x) => s + x, 0) * (7 / im.length);
      if (week >= 150) good.push(`${fmt(week)} minutos de intensidade nos últimos 7 dias. A OMS recomenda 150 por semana: meta cumprida.`);
      else attention.push(`${fmt(week)} minutos de intensidade nos últimos 7 dias. A OMS recomenda pelo menos 150 por semana.`);
    }

    // Sono
    const sl = last7((d) => (d.sleep ? d.sleep.total : null));
    if (sl.length >= 4) {
      const a = avg(sl);
      const short = sl.filter((x) => x < 6 * 3600).length;
      if (a >= 7 * 3600) good.push(`Você dormiu em média ${hm(a)} por noite nesta semana.`);
      else attention.push(`Você dormiu em média ${hm(a)} por noite nesta semana${short ? `, com ${short} noite${short > 1 ? 's' : ''} abaixo de 6 horas` : ''}. Adultos precisam de 7 horas ou mais; sono curto aumenta a fome e dificulta perder gordura.`);
    }

    // FC de repouso vs. seu normal
    const rhr = last7((d) => d.restingHr || null), rhrBase = base((d) => d.restingHr || null);
    if (rhr.length >= 4 && rhrBase.length >= 10) {
      const diff = avg(rhr) - avg(rhrBase);
      if (diff >= 4) attention.push(`Sua FC de repouso está ${fmt(diff)} bpm acima do seu normal (${fmt(avg(rhr))} contra ${fmt(avg(rhrBase))}). Pode ser cansaço, estresse, álcool, calor ou início de gripe: vale pegar leve.`);
      else if (diff <= -2) good.push(`Sua FC de repouso caiu ${fmt(-diff)} bpm em relação ao seu normal (${fmt(avg(rhr))} bpm), sinal de bom condicionamento e recuperação.`);
    } else if (rhr.length >= 4) {
      const a = avg(rhr);
      if (a < 60) good.push(`FC de repouso média de ${fmt(a)} bpm, um valor de pessoa condicionada.`);
      else if (a > 80) attention.push(`FC de repouso média de ${fmt(a)} bpm, acima do ideal. Atividade aeróbica regular costuma baixá-la.`);
    }

    // VFC
    const hrv = last7((d) => d.hrv || null), hrvBase = base((d) => d.hrv || null);
    if (hrv.length >= 4 && hrvBase.length >= 10) {
      const rel = avg(hrv) / avg(hrvBase) - 1;
      if (rel <= -0.12) attention.push(`Sua VFC noturna está ${fmt(-rel * 100)}% abaixo do seu normal. Corpo pedindo recuperação: priorize sono e treinos leves.`);
      else if (rel >= 0.08) good.push(`Sua VFC noturna está ${fmt(rel * 100)}% acima do seu normal, sinal de boa recuperação.`);
    }

    // Estresse
    const st = last7((d) => (d.stress != null ? d.stress : null));
    if (st.length >= 4) {
      const a = avg(st);
      if (a > 50) attention.push(`Estresse médio de ${fmt(a)} nesta semana (escala do Garmin), na faixa média/alta.`);
      else if (a <= 25) good.push(`Estresse médio de ${fmt(a)} nesta semana, em nível de repouso.`);
    }

    // Body Battery
    const bb = last7((d) => d.bbHigh || null);
    if (bb.length >= 4) {
      const a = avg(bb);
      if (a < 50) attention.push(`Seu Body Battery chega em média a só ${fmt(a)} ao acordar: você não está recarregando bem à noite.`);
      else if (a >= 80) good.push(`Body Battery médio de ${fmt(a)} ao acordar: boa recarga noturna.`);
    }

    // Atividades da semana
    const since = dateOf(end).getTime() - 6 * DAY;
    const acts = store.activities.filter((a) => a.ts >= since);
    let summary = '';
    if (acts.length) {
      const min = acts.reduce((s, a) => s + (a.dur || 0), 0) / 60;
      summary = `Nos últimos 7 dias você registrou ${acts.length} atividade${acts.length > 1 ? 's' : ''}, somando ${hm(min * 60)}.`;
    } else {
      summary = 'Nenhuma atividade registrada no relógio nos últimos 7 dias.';
    }

    const energy = energyBalance(store, measurements, end);
    return { end, good, attention, summary, energy };
  }

  /* ---------------- HTML ---------------- */

  function tile(label, value, unit, sub, cls, key) {
    return `<button class="metric" ${key ? `data-series="${key}"` : ''}>
      <div class="label">${label}</div>
      <div class="value">${value}${unit ? `<small>${unit}</small>` : ''}</div>
      ${sub ? `<div class="sub ${cls || ''}">${sub}</div>` : ''}
    </button>`;
  }

  function progress(v, goal) {
    const p = Math.min(100, Math.max(0, (v / goal) * 100));
    return `<div class="progress"><span style="width:${p.toFixed(1)}%"></span></div>`;
  }

  function stressLabel(v) {
    if (v == null) return '';
    return v <= 25 ? 'repouso' : v <= 50 ? 'baixo' : v <= 75 ? 'médio' : 'alto';
  }

  function dayHTML(store, key) {
    const d = store.days[key] || {};
    const tiles = [];
    if (d.steps != null) {
      const goal = d.stepGoal || 8000;
      tiles.push(`<button class="metric" data-series="steps">
        <div class="label">Passos</div>
        <div class="value">${fmt(d.steps)}</div>
        <div class="sub">meta ${fmt(goal)}${d.distance ? ` · ${fmt(d.distance / 1000, 1)} km` : ''}</div>
        ${progress(d.steps, goal)}
      </button>`);
    }
    if (d.sleep) {
      const s = d.sleep;
      const tot = s.deep + s.light + s.rem + s.awake || 1;
      const bar = ['deep', 'light', 'rem', 'awake'].map((k) => `<span class="sl-${k}" style="width:${((s[k] / tot) * 100).toFixed(1)}%"></span>`).join('');
      tiles.push(`<button class="metric" data-series="sleep">
        <div class="label">Sono${s.score ? ` <span class="measured">nota ${s.score}</span>` : ''}</div>
        <div class="value">${hm(s.total)}</div>
        <div class="sub">profundo ${hm(s.deep)} · REM ${hm(s.rem)}</div>
        <div class="sleepbar">${bar}</div>
      </button>`);
    }
    if (d.restingHr) tiles.push(tile('FC de repouso', fmt(d.restingHr), 'bpm', d.maxHr ? `máx. do dia ${fmt(d.maxHr)} bpm` : '', '', 'restingHr'));
    if (d.hrv) tiles.push(tile('VFC noturna', fmt(d.hrv), 'ms', d.hrvStatus ? hrvStatusText(d.hrvStatus) : '', '', 'hrv'));
    if (d.bbHigh) tiles.push(tile('Body Battery', `${fmt(d.bbHigh)}<span class="lo"> → ${fmt(d.bbLow)}</span>`, '', d.bbCharged != null ? `+${fmt(d.bbCharged)} recarregado · −${fmt(d.bbDrained)} gasto` : 'máximo → mínimo do dia', '', 'bbHigh'));
    if (d.stress != null) tiles.push(tile('Estresse', fmt(d.stress), '', 'nível ' + stressLabel(d.stress), '', 'stress'));
    if (d.kcalTotal) tiles.push(tile('Gasto calórico', fmt(d.kcalTotal), 'kcal', d.kcalActive != null ? `${fmt(d.kcalActive)} kcal em atividade` : '', '', 'kcalTotal'));
    const im = intensity(d);
    if (im != null) tiles.push(tile('Min. de intensidade', fmt(im), 'min', `${fmt(d.modMin || 0)} moderados · ${fmt(d.vigMin || 0)} vigorosos`, '', 'intensity'));
    if (d.vo2max) tiles.push(tile('VO₂ máx.', fmt(d.vo2max, 0), '', 'capacidade aeróbica'));
    if (d.spo2) tiles.push(tile('Oxigenação (SpO₂)', fmt(d.spo2), '%', 'média'));
    if (d.respiration) tiles.push(tile('Respiração', fmt(d.respiration), 'rpm', 'média acordado'));
    if (d.readiness != null) tiles.push(tile('Prontidão p/ treino', fmt(d.readiness), '', ''));
    return tiles.length ? tiles.join('') : '<div class="card muted">Sem dados do relógio neste dia.</div>';
  }

  function hrvStatusText(s) {
    const map = { BALANCED: 'equilibrada', UNBALANCED: 'desequilibrada', LOW: 'baixa', POOR: 'muito baixa', NONE: '' };
    return map[String(s).toUpperCase()] != null ? map[String(s).toUpperCase()] : String(s).toLowerCase();
  }

  function analysisHTML(a) {
    const li = (arr, cls) => arr.map((t) => `<li class="${cls}">${esc(t)}</li>`).join('');
    let energy = '';
    if (a.energy) {
      const e = a.energy;
      const dir = Math.abs(e.kgPerWeek) < 0.1 ? 'estável' : e.kgPerWeek < 0 ? `caindo ${fmt(-e.kgPerWeek, 2)} kg por semana` : `subindo ${fmt(e.kgPerWeek, 2)} kg por semana`;
      energy = `<h3>Peso × gasto calórico</h3>
        <p class="trend">Nas últimas 4 semanas o relógio estimou um gasto médio de <b>${fmt(e.burn)} kcal/dia</b> e a balança mostra o peso ${dir}. Isso indica que você comeu em média cerca de <b>${fmt(Math.round(e.intake / 50) * 50)} kcal/dia</b>${Math.abs(e.deficit) >= 100 ? ` (${e.deficit > 0 ? 'déficit' : 'excesso'} de ~${fmt(Math.round(Math.abs(e.deficit) / 50) * 50)} kcal/dia)` : ''}.</p>
        <p class="muted small">Estimativa grosseira: o gasto do relógio pode errar 10% a 20%, e o peso varia com água e intestino. Serve para ver a tendência.</p>`;
    }
    return `<p>${esc(a.summary)}</p>
      ${a.attention.length ? `<h3>Pontos de atenção</h3><ul class="analysis">${li(a.attention, 'warn')}</ul>` : ''}
      ${a.good.length ? `<h3>Pontos positivos</h3><ul class="analysis">${li(a.good, 'ok')}</ul>` : ''}
      ${energy}
      <p class="muted small">Análise informativa, feita com os dados do relógio comparados com o seu próprio histórico. Não substitui avaliação médica.</p>`;
  }

  /* ---------------- Gráfico ---------------- */

  function chartHTML(points, def, width) {
    if (points.length < 2) return `<div class="chart-empty">${points.length ? 'Poucos dados neste período.' : 'Sem dados deste índice no período.'}</div>`;
    const W = Math.max(280, width || 320), H = 210;
    const padL = 42, padR = 10, padT = 12, padB = 26;
    const vals = points.map((p) => p.v);
    const goal = def.goalValue;
    let lo = def.kind === 'bar' ? 0 : Math.min(...vals), hi = Math.max(...vals);
    if (goal != null) hi = Math.max(hi, goal);
    if (def.kind !== 'bar') {
      const span = Math.max(1, hi - lo);
      lo = Math.max(0, lo - span * 0.15); hi += span * 0.15;
    } else hi *= 1.05;
    if (hi === lo) hi = lo + 1;
    // Divisões "redondas" no eixo (1, 2, 2,5 ou 5 × 10ⁿ).
    const raw = (hi - lo) / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw);
    lo = Math.floor(lo / step) * step;
    hi = lo + step * Math.max(1, Math.ceil((hi - lo) / step));
    if (def.max != null && hi > def.max) hi = Math.max(lo + step, Math.ceil(def.max / step) * step);
    const ticks = Math.round((hi - lo) / step);
    const tickDec = step % 1 ? 1 : 0;
    const t0 = points[0].t, t1 = points[points.length - 1].t;
    const n = Math.max(1, Math.round((t1 - t0) / DAY) + 1);
    const plotW = W - padL - padR;
    const x = (t) => padL + (def.kind === 'bar' ? ((t - t0) / DAY + 0.5) * (plotW / n) : ((t - t0) / Math.max(1, t1 - t0)) * plotW);
    const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const out = [];
    for (let i = 0; i <= ticks; i++) {
      const v = lo + step * i;
      const lbl = v >= 10000 ? fmt(v / 1000, v % 1000 ? 1 : 0) + ' mil' : v.toLocaleString('pt-BR', { maximumFractionDigits: tickDec });
      out.push(`<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-label" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${lbl}</text>`);
    }
    const dfmt = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    out.push(`<text class="axis-label" x="${padL}" y="${H - 6}">${dfmt(t0)}</text><text class="axis-label" x="${W - padR}" y="${H - 6}" text-anchor="end">${dfmt(t1)}</text>`);
    if (goal != null && goal <= hi) {
      out.push(`<line class="goal" x1="${padL}" x2="${W - padR}" y1="${y(goal)}" y2="${y(goal)}"/>`);
    }
    if (def.kind === 'bar') {
      const bw = Math.max(1.5, (plotW / n) * 0.7);
      points.forEach((p) => {
        const cls = goal != null && p.v >= goal ? 'barv hit' : 'barv';
        out.push(`<rect class="${cls}" x="${(x(p.t) - bw / 2).toFixed(1)}" y="${y(p.v).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, H - padB - y(p.v)).toFixed(1)}" rx="${Math.min(3, bw / 3).toFixed(1)}"><title>${dfmt(p.t)}: ${fmt(p.v, def.dec)} ${def.unit}</title></rect>`);
      });
    } else {
      const line = points.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
      out.push(`<path class="line" d="${line}"/>`);
      if (points.length <= 45) out.push(points.map((p) => `<circle class="dot" cx="${x(p.t).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3"><title>${dfmt(p.t)}: ${fmt(p.v, def.dec)} ${def.unit}</title></circle>`).join(''));
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de ${esc(def.label)}">${out.join('')}</svg>`;
  }

  function seriesPoints(store, measurements, key, rangeDays) {
    const def = SERIES[key];
    const end = latestKey(store);
    const sinceT = rangeDays ? (end ? dateOf(end).getTime() : Date.now()) - (rangeDays - 1) * DAY : 0;
    if (key === 'weight') {
      return measurements.filter((m) => m.ts >= sinceT).map((m) => ({ t: m.ts, v: m.weight }));
    }
    return Object.keys(store.days).sort()
      .map((k) => ({ t: dateOf(k).getTime(), v: def.get(store.days[k]) }))
      .filter((p) => p.t >= sinceT && p.v != null && Number.isFinite(p.v));
  }

  /* ---------------- Atividades ---------------- */

  const TYPES = {
    running: ['Corrida', '🏃'], treadmill_running: ['Esteira', '🏃'], trail_running: ['Corrida em trilha', '🏃'], track_running: ['Corrida na pista', '🏃'], indoor_running: ['Corrida indoor', '🏃'],
    walking: ['Caminhada', '🚶'], casual_walking: ['Caminhada', '🚶'], speed_walking: ['Caminhada rápida', '🚶'], hiking: ['Trilha', '🥾'],
    cycling: ['Ciclismo', '🚴'], road_biking: ['Ciclismo', '🚴'], mountain_biking: ['Mountain bike', '🚵'], indoor_cycling: ['Bike indoor', '🚴'], virtual_ride: ['Bike virtual', '🚴'], e_bike_fitness: ['E-bike', '🚴'],
    lap_swimming: ['Natação', '🏊'], open_water_swimming: ['Águas abertas', '🏊'], swimming: ['Natação', '🏊'],
    strength_training: ['Musculação', '🏋️'], indoor_cardio: ['Cardio', '💪'], hiit: ['HIIT', '💪'], elliptical: ['Elíptico', '💪'], stair_climbing: ['Escada', '💪'],
    yoga: ['Yoga', '🧘'], pilates: ['Pilates', '🧘'], breathwork: ['Respiração', '🧘'], meditation: ['Meditação', '🧘'],
    tennis: ['Tênis', '🎾'], padel: ['Padel', '🎾'], pickleball: ['Pickleball', '🎾'], soccer: ['Futebol', '⚽'], basketball: ['Basquete', '🏀'], volleyball: ['Vôlei', '🏐'],
    rowing: ['Remo', '🚣'], indoor_rowing: ['Remo indoor', '🚣'], stand_up_paddleboarding: ['Stand up paddle', '🏄'], surfing: ['Surfe', '🏄'],
  };
  function typeInfo(t) {
    if (TYPES[t]) return TYPES[t];
    const name = String(t || 'Atividade').replace(/_/g, ' ');
    return [name.charAt(0).toUpperCase() + name.slice(1), '⏱️'];
  }

  function activitiesHTML(list, limit) {
    if (!list.length) return '<div class="card muted">Nenhuma atividade importada.</div>';
    return list.slice().sort((a, b) => b.ts - a.ts).slice(0, limit || 15).map((a) => {
      const [label, icon] = typeInfo(a.type);
      const d = new Date(a.ts);
      const when = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }) + ' · ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const parts = [
        a.dur ? hm(a.dur) : null,
        a.dist && a.dist > 100 ? fmt(a.dist / 1000, 2) + ' km' : null,
        a.kcal ? fmt(a.kcal) + ' kcal' : null,
        a.avgHr ? 'FC ' + fmt(a.avgHr) : null,
      ].filter(Boolean).join(' · ');
      const pace = /run|walk|hik/.test(a.type) && a.dist > 500 && a.dur ? paceText(a.dur / (a.dist / 1000)) : '';
      const title = a.name && !/^[A-Za-z_]+$/.test(a.name) ? a.name : label;
      return `<div class="item act">
        <span class="act-ico" aria-hidden="true">${icon}</span>
        <span class="act-main">
          <span class="act-top"><b>${esc(title)}</b><span class="meta">${esc(when)}</span></span>
          <span class="act-stats">${esc(parts)}${pace ? ` · ${pace}/km` : ''}</span>
        </span>
      </div>`;
    }).join('');
  }
  function paceText(secPerKm) {
    const s = Math.round(secPerKm);
    return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  }

  /* ---------------- Resumo para a tela de pesagem ---------------- */

  function stripHTML(store) {
    const k = latestKey(store);
    if (!k) return '';
    const d = store.days[k];
    const today = keyOf(new Date());
    const label = k === today ? 'Hoje' : k === addDays(today, -1) ? 'Ontem' : dateOf(k).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    const items = [
      d.steps != null ? `<span><b>${fmt(d.steps)}</b> passos</span>` : '',
      d.sleep ? `<span><b>${hm(d.sleep.total)}</b> de sono</span>` : '',
      d.restingHr ? `<span><b>${fmt(d.restingHr)}</b> bpm repouso</span>` : '',
      d.bbHigh ? `<span>Body Battery <b>${fmt(d.bbHigh)}</b></span>` : '',
    ].filter(Boolean).join('');
    return `<div class="strip-head"><span>Relógio · ${esc(label)}</span><span class="strip-more">ver saúde ›</span></div><div class="strip-items">${items}</div>`;
  }

  global.Health = {
    SERIES, latestKey, analyze, analysisHTML, dayHTML, chartHTML, seriesPoints, activitiesHTML, stripHTML,
    addDays, dateOf, keyOf, hm,
  };
})(window);
