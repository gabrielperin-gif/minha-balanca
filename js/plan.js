/*
 * Plano: tendência do peso, gasto calórico (TDEE), metas diárias de calorias,
 * macros e micronutrientes, projeção até a meta e gordura pela fita (Marinha
 * dos EUA). Só cálculos; a tela fica em js/today.js.
 */
(function (global) {
  'use strict';

  const DAY = 86400000;
  const KCAL_PER_KG = 7700; // energia aproximada de 1 kg de gordura corporal
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const GOALS = {
    lose: { label: 'Perder gordura', rates: [0.25, 0.5, 0.75, 1], rate: 0.5 },
    maintain: { label: 'Manter o peso e definir', rates: [0], rate: 0 },
    gain: { label: 'Ganhar massa muscular', rates: [0.1, 0.25, 0.4], rate: 0.25 },
  };
  const ACTIVITY = [
    { v: 1.2, label: 'Sedentário (pouco movimento)' },
    { v: 1.375, label: 'Leve (1 a 3 treinos por semana)' },
    { v: 1.55, label: 'Moderado (3 a 5 treinos por semana)' },
    { v: 1.725, label: 'Alto (treino quase todo dia)' },
  ];

  const defaultPlan = () => ({
    goal: '',            // lose | maintain | gain ('' = ainda não definido)
    targetWeight: '',    // kg
    rate: 0.5,           // kg por semana (perder ou ganhar)
    protein: 1.8,        // g por kg de peso
    fatPct: 27,          // % das calorias
    activity: 1.375,     // fator usado só se não houver dados melhores
    tdeeManual: '',      // kcal; se preenchido, vence os cálculos
    startTs: 0,          // início do plano (para a barra de progresso)
    startWeight: '',
    menu: {},            // cardápio planejado: { refeição: [{f, g, q, u}] }
    water: 0,            // meta de água em ml (0 = automática, 35 ml/kg)
  });

  /* ---------------- Peso: tendência ---------------- */

  // Média móvel exponencial do peso (suaviza a variação diária de água e intestino).
  function weightTrend(measurements) {
    const list = measurements.filter((m) => m.weight).slice().sort((a, b) => a.ts - b.ts);
    const out = [];
    let t = null, last = null;
    for (const m of list) {
      if (t == null) t = m.weight;
      else {
        const days = Math.max(0.05, (m.ts - last) / DAY);
        const a = 1 - Math.pow(0.9, days);
        t += a * (m.weight - t);
      }
      last = m.ts;
      out.push({ ts: m.ts, w: m.weight, trend: t });
    }
    return out;
  }

  // Inclinação (kg/dia) por regressão linear das pesagens entre `from` e `to`.
  function weightSlope(measurements, from, to) {
    const pts = measurements.filter((m) => m.weight && m.ts >= from && m.ts <= to);
    if (pts.length < 3) return null;
    const t0 = pts[0].ts;
    const xs = pts.map((m) => (m.ts - t0) / DAY), ys = pts.map((m) => m.weight);
    const span = Math.max(...xs) - Math.min(...xs);
    if (span < 10) return null;
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
    const my = ys.reduce((s, v) => s + v, 0) / ys.length;
    let num = 0, den = 0;
    xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
    return den ? { perDay: num / den, n: pts.length, span } : null;
  }

  /* ---------------- Gasto calórico (TDEE) ---------------- */

  /**
   * @param ctx {measurements, diaryKcal(dateKey)→kcal|null, health, bmr, plan, today, addDays}
   * Fontes, em ordem de preferência:
   *  1. Manual (se o usuário preencheu)
   *  2. Adaptativo: o que você comeu − variação do peso (o mais fiel, precisa de 2 semanas de diário + pesagens)
   *  3. Relógio Garmin: média do gasto total dos últimos 14 dias
   *  4. Estimativa: metabolismo basal × fator de atividade
   */
  function tdee(ctx) {
    const { plan, today, addDays } = ctx;
    const res = { estimate: null, garmin: null, adaptive: null };
    if (ctx.bmr) res.estimate = { value: Math.round(ctx.bmr * (Number(plan.activity) || 1.375)) };

    // Garmin
    const g = [];
    for (let i = 1; i <= 14; i++) {
      const d = ctx.health && ctx.health.days[addDays(today, -i)];
      if (d && d.kcalTotal > 800) g.push(d.kcalTotal);
    }
    if (g.length >= 7) res.garmin = { value: Math.round(g.reduce((s, v) => s + v, 0) / g.length), days: g.length };

    // Adaptativo (últimos 28 dias, sem contar hoje)
    const intake = [];
    for (let i = 1; i <= 28; i++) {
      const k = ctx.diaryKcal(addDays(today, -i));
      if (k != null && k >= 600) intake.push(k);
    }
    const end = new Date(today + 'T00:00:00').getTime();
    const slope = weightSlope(ctx.measurements, end - 28 * DAY, end);
    if (intake.length >= 10 && slope && slope.n >= 4) {
      const avg = intake.reduce((s, v) => s + v, 0) / intake.length;
      const v = avg - slope.perDay * KCAL_PER_KG;
      const ad = { value: Math.round(v), days: intake.length, intake: Math.round(avg), kgPerWeek: slope.perDay * 7 };
      // Gasto abaixo do metabolismo basal + 10% não é plausível: o diário deve estar incompleto.
      if (ctx.bmr && v < ctx.bmr * 1.1) res.adaptiveLow = ad;
      else if (v > 1000 && v < 6000) res.adaptive = ad;
    }

    let pick = null;
    if (Number(plan.tdeeManual) > 800) pick = { value: Number(plan.tdeeManual), source: 'manual', label: 'informado por você' };
    else if (res.adaptive) pick = Object.assign({ source: 'adaptive', label: `calculado pelo seu diário e pela balança (${res.adaptive.days} dias)` }, res.adaptive);
    else if (res.garmin) pick = Object.assign({ source: 'garmin', label: `média do relógio Garmin (${res.garmin.days} dias)` }, res.garmin);
    else if (res.estimate) pick = Object.assign({ source: 'estimate', label: 'estimado pelo metabolismo basal × atividade' }, res.estimate);
    return pick ? Object.assign(pick, { all: res }) : null;
  }

  /* ---------------- Metas diárias ---------------- */

  /**
   * @param o {plan, tdee, bmr, weight, height, male, age, fat}
   */
  function targets(o) {
    const { plan, male } = o;
    if (!o.tdee || !o.weight) return null;
    const goal = plan.goal || 'maintain';
    const rate = Math.abs(Number(plan.rate) || 0);
    let kcal = o.tdee;
    let note = '';
    if (goal === 'lose' && rate) {
      let deficit = (rate * KCAL_PER_KG) / 7;
      const cap = o.tdee * 0.25;
      if (deficit > cap) { deficit = cap; note = 'O déficit foi limitado a 25% do seu gasto para preservar músculo e energia.'; }
      kcal = o.tdee - deficit;
      const floor = Math.max(o.bmr || 0, male ? 1500 : 1200);
      if (kcal < floor) { kcal = floor; note = 'A meta foi limitada ao seu metabolismo basal: abaixo disso a dieta fica difícil de manter e você perde músculo.'; }
    } else if (goal === 'gain' && rate) {
      kcal = o.tdee + Math.min((rate * KCAL_PER_KG) / 7, o.tdee * 0.15);
    }
    kcal = Math.round(kcal / 10) * 10;

    // Proteína por kg: com obesidade, usa o peso de IMC 25 para não exagerar.
    const hm = o.height / 100;
    const refW = o.height && o.weight / (hm * hm) > 30 ? 25 * hm * hm : o.weight;
    const p = Math.round((Number(plan.protein) || 1.8) * refW);
    const f = Math.round(Math.max(0.6 * refW, (kcal * (Number(plan.fatPct) || 27)) / 100 / 9));
    const c = Math.max(0, Math.round((kcal - p * 4 - f * 9) / 4));
    const fib = Math.round((kcal / 1000) * 14);
    const real = goal === 'lose' ? (o.tdee - kcal) * 7 / KCAL_PER_KG : goal === 'gain' ? (kcal - o.tdee) * 7 / KCAL_PER_KG : 0;
    return {
      kcal, p, c, f, fib,
      sat: Math.round((kcal * 0.1) / 9), // limite: 10% das calorias
      water: Number(plan.water) || Math.round((o.weight * 35) / 50) * 50,
      kgPerWeek: real, note, goal,
    };
  }

  // Projeção até a meta de peso.
  function projection(o) {
    const target = Number(o.plan.targetWeight);
    if (!target || !o.weight) return null;
    const diff = o.weight - target;
    const out = { target, diff, done: Math.abs(diff) < 0.3 };
    if (o.plannedKgPerWeek > 0.01) out.plannedWeeks = Math.abs(diff) / o.plannedKgPerWeek;
    if (o.actualKgPerWeek != null) {
      const moving = Math.sign(-o.actualKgPerWeek) === Math.sign(diff) && Math.abs(o.actualKgPerWeek) > 0.05;
      out.actualKgPerWeek = o.actualKgPerWeek;
      if (moving) out.actualWeeks = Math.abs(diff / o.actualKgPerWeek);
    }
    return out;
  }

  /* ---------------- Fita métrica ---------------- */

  // % de gordura pelo método da Marinha dos EUA (Hodgdon e Beckett, 1984). Medidas em cm.
  function navyFat(male, height, waist, neck, hip) {
    if (!height || !waist || !neck) return null;
    let v;
    if (male) {
      if (waist - neck <= 0) return null;
      v = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(height)) - 450;
    } else {
      if (!hip || waist + hip - neck <= 0) return null;
      v = 495 / (1.29579 - 0.35004 * Math.log10(waist + hip - neck) + 0.221 * Math.log10(height)) - 450;
    }
    return clamp(v, 3, 60);
  }

  const MEASURES = [
    { k: 'waist', label: 'Cintura', hint: 'Na altura do umbigo, relaxado, ao fim de uma expiração normal.' },
    { k: 'hip', label: 'Quadril', hint: 'Na parte mais larga do bumbum, pés juntos.' },
    { k: 'neck', label: 'Pescoço', hint: 'Logo abaixo do pomo de adão, fita levemente inclinada para a frente.' },
    { k: 'chest', label: 'Peito', hint: 'Na linha dos mamilos, braços relaxados.' },
    { k: 'arm', label: 'Braço', hint: 'Bíceps contraído, na parte mais grossa.' },
    { k: 'thigh', label: 'Coxa', hint: 'Na parte mais grossa, de pé, perna relaxada.' },
  ];

  global.Plan = { GOALS, ACTIVITY, MEASURES, KCAL_PER_KG, defaultPlan, weightTrend, weightSlope, tdee, targets, projection, navyFat };
})(window);
