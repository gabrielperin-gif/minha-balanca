/*
 * Composição corporal a partir de peso + impedância (balança de 4 eletrodos,
 * corrente pé-a-pé).
 *
 * O que a balança MEDE: peso e impedância. Todo o resto é ESTIMADO:
 *  - Massa livre de gordura: Sun et al., 2003 (Am J Clin Nutr 77:331)
 *  - Músculo esquelético: Janssen et al., 2000 (J Appl Physiol 89:465)
 *  - Água: hidratação média da massa magra de 73,2% (Wang et al., 1999)
 *  - Osso e proteína: proporções médias da massa magra (Wang, modelo de 5 níveis)
 *  - Metabolismo basal: Katch-McArdle (massa magra) ou Mifflin-St Jeor
 *  - Idade metabólica: idade em que o metabolismo médio (Mifflin) = o seu
 *  - Gordura visceral: índice 1-30 aproximado a partir de gordura, idade, sexo
 *    e, se informada, cintura (relação cintura/altura, Ashwell 2012)
 *  - Sem impedância: % de gordura pelo IMC (Deurenberg, 1991)
 */
(function (global) {
  'use strict';

  function ageAt(birthISO, when) {
    if (!birthISO) return null;
    const b = new Date(birthISO + 'T00:00:00');
    const d = new Date(when);
    let a = d.getFullYear() - b.getFullYear();
    const m = d.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && d.getDate() < b.getDate())) a--;
    return a;
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ---------- Faixas de referência ---------- */

  // Gordura corporal (Gallagher et al., 2000), por sexo e faixa etária.
  function fatBands(male, age) {
    const i = age >= 60 ? 2 : age >= 40 ? 1 : 0;
    const t = male
      ? [[8, 20, 25], [11, 22, 28], [13, 25, 30]][i]
      : [[21, 33, 39], [23, 34, 40], [24, 36, 42]][i];
    return t;
  }

  // Músculo esquelético em % do peso (média ± 1 DP de Janssen 2000).
  const muscleBands = (male) => (male ? [33.3, 43.5] : [25.1, 36.1]);

  // Massa óssea típica por peso (tabela de referência usada em balanças BIA).
  function boneRef(male, w) {
    if (male) return w < 60 ? 2.5 : w < 75 ? 2.9 : 3.2;
    return w < 45 ? 1.8 : w < 60 ? 2.2 : 2.5;
  }

  /* ---------- Avaliação genérica por faixas ---------- */

  // bands: [{to, level, label}], em ordem crescente; o último sem "to".
  function rate(value, bands) {
    for (const b of bands) if (b.to == null || value < b.to) return { level: b.level, label: b.label };
    return null;
  }

  // Gordura visceral (índice 1-30). Modelo aproximado, calibrado para a escala
  // usada pelas balanças comerciais (1-9 bom, 10-12 atenção, 13+ alto).
  function visceralIndex(male, age, fat, whtr) {
    let vis = male
      ? 1 + 0.45 * Math.max(0, fat - 8) + 0.1 * Math.max(0, age - 20)
      : 1 + 0.3 * Math.max(0, fat - 18) + 0.08 * Math.max(0, age - 20);
    if (whtr) {
      const visW = male ? (whtr - 0.4) * 60 : (whtr - 0.42) * 50;
      vis = (vis + Math.max(1, visW)) / 2;
    }
    return Math.round(clamp(vis, 1, 30));
  }

  // Faixa de gordura de quem está "em forma de verdade" (atletas recreativos),
  // bem mais exigente que a faixa saudável de Gallagher.
  function fatIdeal(male, age) {
    const i = age >= 60 ? 2 : age >= 40 ? 1 : 0;
    return male ? [[10, 14], [12, 16], [14, 18]][i] : [[18, 22], [20, 24], [22, 26]][i];
  }

  /* ---------- Cálculo principal ---------- */

  /**
   * @param {{sex:'M'|'F', birth:string, height:number, waist?:number, fatOffset?:number}} profile
   * @param {{weight:number, impedance:number|null, ts:number}} m
   */
  function compute(profile, m) {
    const w = m.weight;
    const h = Number(profile.height);
    const male = profile.sex === 'M';
    const age = ageAt(profile.birth, m.ts);
    const out = { weight: w, age, male, impedance: m.impedance || null, complete: false };
    if (!h || age == null || !profile.sex) return out; // perfil incompleto: só o peso
    out.complete = true;
    out.height = h;

    const hm = h / 100;
    const offset = Number(profile.fatOffset) || 0;
    const imp = m.impedance && m.impedance > 100 && m.impedance < 1500 ? m.impedance : null;
    out.hasImpedance = !!imp;

    out.bmi = w / (hm * hm);

    let ffm;
    if (imp) {
      const hr = (h * h) / imp;
      ffm = male
        ? -10.68 + 0.65 * hr + 0.26 * w + 0.02 * imp
        : -9.53 + 0.69 * hr + 0.17 * w + 0.02 * imp;
      ffm = clamp(ffm, w * 0.4, w * 0.97);
      out.fat = clamp(((w - ffm) / w) * 100 + offset, 3, 70);
      ffm = w * (1 - out.fat / 100);
      out.skeletal = clamp(0.401 * hr + 3.825 * (male ? 1 : 0) - 0.071 * age + 5.102, 5, ffm * 0.7);
    } else if (Number(m.fatPct) >= 3 && Number(m.fatPct) <= 70) {
      // Sem Bluetooth (ex.: iPhone): % de gordura digitada do app da própria balança.
      out.fatFromApp = true;
      out.fat = Number(m.fatPct);
      ffm = w * (1 - out.fat / 100);
      out.skeletal = ffm * (male ? 0.53 : 0.5);
    } else {
      out.fat = clamp(1.2 * out.bmi + 0.23 * age - 10.8 * (male ? 1 : 0) - 5.4 + offset, 3, 70);
      ffm = w * (1 - out.fat / 100);
      out.skeletal = ffm * (male ? 0.53 : 0.5);
    }

    out.leanMass = ffm;
    out.fatMass = w - ffm;
    out.skeletalPct = (out.skeletal / w) * 100;
    const tbw = ffm * 0.732;
    out.water = (tbw / w) * 100;
    out.bone = clamp(ffm * 0.052, 1.2, 5);
    out.muscleMass = ffm - out.bone; // "massa muscular" como nas balanças comerciais
    out.protein = clamp(((ffm - tbw - out.bone * 1.2) / w) * 100, 5, 30);

    const mifflin = 10 * w + 6.25 * h - 5 * age + (male ? 5 : -161);
    const fatKnown = !!(imp || out.fatFromApp);
    out.bmr = fatKnown ? 370 + 21.6 * ffm : mifflin;
    // Idade metabólica: compara seu metabolismo (Katch-McArdle) com o de uma
    // pessoa de referência de mesmo sexo, idade e peso, com gordura no limite
    // saudável da faixa etária. Cada ~10 kcal de diferença ≈ 1 ano.
    if (fatKnown) {
      const refFat = fatBands(male, age)[1];
      const refBmr = 370 + 21.6 * w * (1 - refFat / 100);
      out.metabolicAge = Math.round(clamp(age + (refBmr - out.bmr) / 10, Math.max(12, age - 20), Math.min(90, age + 20)));
    }

    const waist = Number(profile.waist) || null;
    if (waist) {
      out.waist = waist;
      out.whtr = waist / h;
    }
    out.visceral = visceralIndex(male, age, out.fat, out.whtr);

    out.idealWeight = 22 * hm * hm;
    out.healthyMin = 18.5 * hm * hm;
    out.healthyMax = 24.9 * hm * hm;

    // Avaliações
    const [f0, f1, f2] = fatBands(male, age);
    out.fatBands = [f0, f1, f2];
    const [m0, m1] = muscleBands(male);
    const bref = boneRef(male, w);
    out.boneRef = bref;

    // Faixas (valores absolutos) — usadas para avaliar e para desenhar as barras.
    const B = {
      bmi: [
        { to: 18.5, level: 'warn', label: 'Abaixo do peso' },
        { to: 25, level: 'ok', label: 'Normal' },
        { to: 30, level: 'warn', label: 'Sobrepeso' },
        { level: 'bad', label: 'Obesidade' },
      ],
      fat: [
        { to: f0, level: 'warn', label: 'Baixo' },
        { to: f1, level: 'ok', label: 'Bom' },
        { to: f2, level: 'warn', label: 'Alto' },
        { level: 'bad', label: 'Muito alto' },
      ],
      visceral: [
        { to: 10, level: 'ok', label: 'Bom' },
        { to: 13, level: 'warn', label: 'Atenção' },
        { level: 'bad', label: 'Alto' },
      ],
      skeletal: [
        { to: m0, level: 'warn', label: 'Baixo' },
        { to: m1, level: 'ok', label: 'Bom' },
        { level: 'ok', label: 'Ótimo' },
      ],
      water: male
        ? [{ to: 50, level: 'warn', label: 'Baixa' }, { to: 65, level: 'ok', label: 'Boa' }, { level: 'ok', label: 'Ótima' }]
        : [{ to: 45, level: 'warn', label: 'Baixa' }, { to: 60, level: 'ok', label: 'Boa' }, { level: 'ok', label: 'Ótima' }],
      protein: [
        { to: 15, level: 'warn', label: 'Baixa' },
        { to: 20, level: 'ok', label: 'Boa' },
        { level: 'ok', label: 'Ótima' },
      ],
      bone: [
        { to: Math.round((bref - 0.2) * 10) / 10, level: 'warn', label: 'Abaixo da média' },
        { level: 'ok', label: 'Normal' },
      ],
      metabolicAge: [
        { to: age - 4, level: 'ok', label: 'Ótima' },
        { to: age + 1, level: 'ok', label: 'Boa' },
        { to: age + 6, level: 'warn', label: 'Regular' },
        { level: 'bad', label: 'Ruim' },
      ],
      whtr: [
        { to: 0.5, level: 'ok', label: 'Boa' },
        { to: 0.6, level: 'warn', label: 'Atenção' },
        { level: 'bad', label: 'Alta' },
      ],
    };
    out.bands = B;
    out.ratings = {
      bmi: rate(out.bmi, B.bmi),
      fat: rate(out.fat, B.fat),
      visceral: rate(out.visceral, B.visceral),
      skeletal: rate(out.skeletalPct, B.skeletal),
      water: rate(out.water, B.water),
      protein: rate(out.protein, B.protein),
      bone: rate(out.bone, B.bone),
    };
    if (out.metabolicAge != null) out.ratings.metabolicAge = rate(out.metabolicAge, B.metabolicAge);
    if (out.whtr) out.ratings.whtr = rate(out.whtr, B.whtr);

    // Tipo corporal (matriz gordura × músculo)
    const fatLvl = out.fat < f0 ? 0 : out.fat < f1 ? 1 : 2;
    const musLvl = out.skeletalPct < m0 ? 0 : out.skeletalPct < m1 ? 1 : 2;
    out.bodyType = [
      ['Magro', 'Magro e musculoso', 'Muito musculoso'],
      ['Pouco exercitado', 'Equilibrado', 'Equilibrado e musculoso'],
      ['Obesidade oculta', 'Acima do peso', 'Robusto'],
    ][fatLvl][musLvl];

    out.score = score(out);
    return out;
  }

  /* ---------- Pontuação do físico 0-100 ----------
   * Escala contínua: 100 não é "saudável", é físico de atleta. Estar dentro
   * das faixas saudáveis dá por volta de 65-75; daí para cima cada ponto vem de
   * menos gordura, mais músculo e cintura menor.
   */
  const TIERS = [
    { min: 95, label: 'Elite' },
    { min: 85, label: 'Atlético' },
    { min: 75, label: 'Em forma' },
    { min: 65, label: 'Saudável' },
    { min: 50, label: 'Regular' },
    { min: 0, label: 'Precisa de atenção' },
  ];
  const PARTS = [
    { k: 'fat', label: 'Gordura', w: 35 },
    { k: 'muscle', label: 'Músculo', w: 25 },
    { k: 'visceral', label: 'Gordura visceral', w: 15 },
    { k: 'whtr', label: 'Cintura', w: 10 },
    { k: 'bmi', label: 'IMC', w: 5 },
    { k: 'metabolicAge', label: 'Idade metabólica', w: 5 },
    { k: 'water', label: 'Água', w: 5 },
  ];

  // Interpolação linear por pontos [[x, y], ...] (x crescente).
  function pw(x, pts) {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      if (x <= x1) {
        const [x0, y0] = pts[i - 1];
        return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
      }
    }
    return pts[pts.length - 1][1];
  }

  // Estado mínimo para recalcular a pontuação (também em simulações).
  function stateOf(r) {
    return {
      male: r.male, age: r.age, h: r.height, w: r.weight, fatMass: r.fatMass, ffm: r.leanMass,
      skeletal: r.skeletal, waist: r.waist || null, hasImp: r.hasImpedance || !!r.fatFromApp,
    };
  }

  function partsOf(s) {
    const { male, age, h, w } = s;
    const fat = (s.fatMass / w) * 100;
    const [lo, hi] = fatIdeal(male, age);
    const [, f1, f2] = fatBands(male, age);
    const ess = male ? 5 : 13;
    const [m0, m1] = muscleBands(male);
    const bmi = w / ((h / 100) ** 2);
    const whtr = s.waist ? s.waist / h : null;
    const top = fat <= f1 ? 27 : 25; // IMC alto com pouca gordura é músculo
    const p = {
      fat: pw(fat, [[ess - 2, 0.3], [ess, 0.6], [lo, 1], [hi, 1], [f1, 0.55], [f2, 0.25], [f2 + 8, 0]]),
      muscle: pw((s.skeletal / w) * 100, [[m0 - 6, 0], [m0, 0.45], [(m0 + m1) / 2, 0.75], [m1, 0.92], [m1 + 3, 1]]),
      visceral: pw(visceralIndex(male, age, fat, whtr), [[5, 1], [9, 0.75], [12, 0.45], [15, 0.2], [20, 0]]),
      bmi: pw(bmi, [[16, 0], [18.5, 0.6], [20, 1], [top, 1], [top + 3, 0.5], [35, 0]]),
      water: pw(((s.ffm * 0.732) / w) * 100, male ? [[45, 0], [50, 0.5], [55, 0.85], [60, 1]] : [[40, 0], [45, 0.5], [50, 0.85], [55, 1]]),
    };
    if (whtr) p.whtr = pw(whtr, [[0.43, 1], [0.5, 0.7], [0.55, 0.4], [0.6, 0.15], [0.65, 0]]);
    if (s.hasImp) {
      const refBmr = 370 + 21.6 * w * (1 - fatBands(male, age)[1] / 100);
      const d = clamp((refBmr - (370 + 21.6 * s.ffm)) / 10, -20, 20);
      p.metabolicAge = pw(d, [[-10, 1], [-5, 0.9], [0, 0.7], [5, 0.4], [10, 0.1], [15, 0]]);
    }
    return p;
  }

  function scoreOfState(s) {
    const p = partsOf(s);
    let total = 0, max = 0;
    const parts = [];
    for (const d of PARTS) {
      if (p[d.k] == null) continue;
      max += d.w;
      total += d.w * p[d.k];
      parts.push({ k: d.k, label: d.label, frac: p[d.k], w: d.w });
    }
    const raw = (total / max) * 100;
    const value = Math.round(raw);
    // Pontos de cada parte na escala 0-100 (a soma dá a nota).
    parts.forEach((x) => { x.max = (x.w / max) * 100; x.pts = x.frac * x.max; });
    return { value, raw, parts };
  }

  const tierOf = (v) => TIERS.findIndex((t) => v >= t.min);

  function score(r) {
    const { value, raw, parts } = scoreOfState(stateOf(r));
    const ti = tierOf(value);
    const level = value >= 65 ? 'ok' : value >= 50 ? 'warn' : 'bad';
    return { value, raw, label: TIERS[ti].label, level, tier: TIERS.length - 1 - ti, tiers: TIERS.length, parts };
  }

  // Simula perder `fatLoss` kg de gordura e ganhar `leanGain` kg de massa magra.
  function simulate(r, fatLoss, leanGain) {
    const s = stateOf(r);
    s.fatMass = Math.max(0.5, s.fatMass - fatLoss);
    s.ffm += leanGain;
    s.skeletal += leanGain * 0.6; // ~60% do ganho de massa magra é músculo esquelético
    s.w = s.fatMass + s.ffm;
    if (s.waist) s.waist = Math.max(50, s.waist - fatLoss * 0.8); // ~0,8 cm de cintura por kg de gordura
    return scoreOfState(s).raw;
  }

  /** O que falta para o próximo nível: kg de gordura a perder ou de massa magra a ganhar. */
  function nextLevel(r) {
    if (!r.complete || !r.score) return null;
    const cur = r.score.value;
    const raw = r.score.raw;
    const ti = tierOf(cur);
    if (ti === 0) return { top: true };
    const target = TIERS[ti - 1];
    const find = (fn, max) => { for (let x = 0.5; x <= max; x += 0.5) if (Math.round(fn(x)) >= target.min) return x; return null; };
    const fatLoss = find((x) => simulate(r, x, 0), Math.max(0, r.fatMass - r.weight * 0.04));
    const leanGain = find((x) => simulate(r, 0, x), 15);
    const both = find((x) => simulate(r, x, x), 15);
    const fatAfter = fatLoss != null ? ((r.fatMass - fatLoss) / (r.weight - fatLoss)) * 100 : null;
    // Ganho de pontos por kg, para mostrar o que rende mais.
    const perFat = simulate(r, 1, 0) - raw;
    const perLean = simulate(r, 0, 1) - raw;
    return { target: target.label, at: target.min, missing: target.min - cur, fatLoss, fatAfter, leanGain, both, perFat, perLean };
  }

  /* ---------- Análise em texto ---------- */
  const f1n = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  /**
   * @param r      resultado de compute() da medição atual
   * @param past   resultado de compute() de ~30 dias atrás (ou null)
   * @param days   dias entre as duas
   */
  function analyze(r, past, days) {
    const good = [];
    const attention = [];
    const R = r.ratings;

    // Gordura
    const [f0, f1] = r.fatBands;
    if (R.fat.level === 'ok') good.push(`Gordura corporal na faixa saudável (${f1n(r.fat)}%).`);
    else if (r.fat >= f1) {
      const target = (f1 - 1) / 100;
      const targetW = r.leanMass / (1 - target);
      const lose = r.weight - targetW;
      attention.push(`Gordura corporal de ${f1n(r.fat)}%, acima da faixa saudável (até ${f1}%). Perder cerca de ${f1n(lose)} kg de gordura, mantendo os músculos, te colocaria na faixa.`);
    } else {
      attention.push(`Gordura corporal de ${f1n(r.fat)}%, abaixo do recomendado (${f0}%). Um pouco de gordura é essencial para hormônios e energia.`);
    }

    // Visceral
    if (R.visceral.level === 'ok') good.push(`Gordura visceral em nível bom (${r.visceral}).`);
    else attention.push(`Gordura visceral em nível ${r.visceral} (${R.visceral.label.toLowerCase()}). É a gordura em volta dos órgãos, na barriga. Atividade aeróbica regular e menos açúcar e álcool costumam reduzi-la.`);

    // Músculo
    if (R.skeletal.level === 'ok') good.push(`Músculos em bom nível (${f1n(r.skeletalPct)}% do peso).`);
    else attention.push(`Músculo esquelético abaixo da média (${f1n(r.skeletalPct)}% do peso). Treino de força 2 a 3 vezes por semana e proteína suficiente nas refeições ajudam a ganhar massa.`);

    // Água
    if (R.water.level !== 'ok') attention.push(`Água corporal baixa (${f1n(r.water)}%). Pode ser hidratação insuficiente — ou só o horário da pesagem.`);

    // Proteína
    if (R.protein.level !== 'ok') attention.push(`Proteína corporal baixa (${f1n(r.protein)}%), geralmente ligada a pouca massa muscular.`);

    // IMC
    if (R.bmi.level === 'ok') good.push(`IMC normal (${f1n(r.bmi)}).`);
    else if (r.bmi < 18.5) attention.push(`IMC de ${f1n(r.bmi)}, abaixo do peso. Faixa saudável para sua altura: ${f1n(r.healthyMin)} a ${f1n(r.healthyMax)} kg.`);
    else attention.push(`IMC de ${f1n(r.bmi)} (${R.bmi.label.toLowerCase()}). Faixa saudável para sua altura: ${f1n(r.healthyMin)} a ${f1n(r.healthyMax)} kg. Lembre que o IMC não separa músculo de gordura.`);

    // Idade metabólica
    if (R.metabolicAge) {
      const d = r.metabolicAge - r.age;
      if (d <= 0) good.push(`Idade metabólica de ${r.metabolicAge} anos, ${d < 0 ? `${-d} abaixo da` : 'igual à'} sua idade.`);
      else attention.push(`Idade metabólica de ${r.metabolicAge} anos, ${d} acima da sua idade. Ganhar massa muscular é o que mais acelera o metabolismo.`);
    }

    // Cintura
    if (R.whtr && R.whtr.level !== 'ok') attention.push(`A cintura está acima de metade da sua altura (relação ${r.whtr.toFixed(2).replace('.', ',')}), um sinal ligado a risco cardiovascular.`);

    // Tendência
    let trend = null;
    if (past && days >= 5) {
      const dw = r.weight - past.weight;
      const df = r.fatMass - past.fatMass;
      const dl = r.leanMass - past.leanMass;
      const sg = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + f1n(Math.abs(n));
      let msg = `Em ${days} dias: peso ${sg(dw)} kg, gordura ${sg(df)} kg, massa magra ${sg(dl)} kg.`;
      if (dw < -0.3 && df < 0 && dl >= -0.3) msg += ' Ótimo: o peso perdido veio da gordura.';
      else if (dw < -0.3 && dl < -0.3 && Math.abs(dl) > Math.abs(df)) msg += ' Atenção: boa parte do peso perdido foi massa magra. Mais proteína e treino de força ajudam a preservá-la.';
      else if (dw > 0.3 && dl > 0 && df <= 0.2) msg += ' Bom sinal: você ganhou massa magra sem ganhar gordura.';
      else if (df > 0.3) msg += ' A gordura subiu neste período.';
      else if (Math.abs(dw) <= 0.3) msg += ' Peso estável.';
      trend = msg;
    }

    let summary = `Pontuação ${r.score.value}/100 (${r.score.label.toLowerCase()}). Tipo corporal: ${r.bodyType.toLowerCase()}.`;
    if (r.fatFromApp) summary += ' A gordura desta pesagem foi digitada do app da balança; músculo e água são estimados a partir dela.';
    else if (!r.hasImpedance) summary += ' Esta pesagem não teve bioimpedância, então os índices foram estimados pelo IMC e são menos precisos.';

    return { summary, good, attention, trend };
  }

  global.Body = { compute, analyze, ageAt, nextLevel, simulate, TIERS, fatIdeal };
})(window);
