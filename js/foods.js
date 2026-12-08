/*
 * Alimentos: tabela TACO (js/foods-taco.js), alimentos criados pelo usuário e
 * produtos industrializados da Open Food Facts (busca on-line opcional).
 *
 * Todo alimento tem os nutrientes por 100 g (`n`) e uma lista de porções
 * caseiras (`portions`: [{label, g}]).
 */
(function (global) {
  'use strict';

  /* ---------------- Nutrientes e recomendações (adultos) ---------------- */
  // rda(sexo, idade): meta diária (DRI/IOM). type 'max' = limite (sódio, saturada).
  const NUTRIENTS = [
    { k: 'kcal', label: 'Energia', unit: 'kcal', dec: 0, group: 'macro' },
    { k: 'p', label: 'Proteínas', unit: 'g', dec: 1, group: 'macro' },
    { k: 'c', label: 'Carboidratos', unit: 'g', dec: 1, group: 'macro' },
    { k: 'f', label: 'Gorduras', unit: 'g', dec: 1, group: 'macro' },
    { k: 'fib', label: 'Fibras', unit: 'g', dec: 1, group: 'macro' },
    { k: 'sat', label: 'Gordura saturada', unit: 'g', dec: 1, group: 'fat' },
    { k: 'mono', label: 'Gordura monoinsaturada', unit: 'g', dec: 1, group: 'fat' },
    { k: 'poly', label: 'Gordura poli-insaturada', unit: 'g', dec: 1, group: 'fat' },
    { k: 'chol', label: 'Colesterol', unit: 'mg', dec: 0, group: 'fat' },
    { k: 'na', label: 'Sódio', unit: 'mg', dec: 0, group: 'min', type: 'max', rda: () => 2000,
      info: 'Limite de 2.000 mg por dia (OMS), equivalente a 5 g de sal.' },
    { k: 'k', label: 'Potássio', unit: 'mg', dec: 0, group: 'min', rda: (m) => (m ? 3400 : 2600) },
    { k: 'ca', label: 'Cálcio', unit: 'mg', dec: 0, group: 'min', rda: (m, a) => (m ? (a > 70 ? 1200 : 1000) : (a > 50 ? 1200 : 1000)) },
    { k: 'mg', label: 'Magnésio', unit: 'mg', dec: 0, group: 'min', rda: (m, a) => (m ? (a > 30 ? 420 : 400) : (a > 30 ? 320 : 310)) },
    { k: 'fe', label: 'Ferro', unit: 'mg', dec: 1, group: 'min', rda: (m, a) => (m || a > 50 ? 8 : 18) },
    { k: 'zn', label: 'Zinco', unit: 'mg', dec: 1, group: 'min', rda: (m) => (m ? 11 : 8) },
    { k: 'phos', label: 'Fósforo', unit: 'mg', dec: 0, group: 'min', rda: () => 700 },
    { k: 'cu', label: 'Cobre', unit: 'mg', dec: 2, group: 'min', rda: () => 0.9 },
    { k: 'mn', label: 'Manganês', unit: 'mg', dec: 2, group: 'min', rda: (m) => (m ? 2.3 : 1.8) },
    { k: 'vitA', label: 'Vitamina A', unit: 'µg', dec: 0, group: 'vit', rda: (m) => (m ? 900 : 700) },
    { k: 'vitC', label: 'Vitamina C', unit: 'mg', dec: 0, group: 'vit', rda: (m) => (m ? 90 : 75) },
    { k: 'b1', label: 'Vitamina B1 (tiamina)', unit: 'mg', dec: 2, group: 'vit', rda: (m) => (m ? 1.2 : 1.1) },
    { k: 'b2', label: 'Vitamina B2 (riboflavina)', unit: 'mg', dec: 2, group: 'vit', rda: (m) => (m ? 1.3 : 1.1) },
    { k: 'b3', label: 'Vitamina B3 (niacina)', unit: 'mg', dec: 1, group: 'vit', rda: (m) => (m ? 16 : 14) },
    { k: 'b6', label: 'Vitamina B6', unit: 'mg', dec: 2, group: 'vit', rda: (m, a) => (a > 50 ? (m ? 1.7 : 1.5) : 1.3) },
  ];
  const NKEYS = NUTRIENTS.map((n) => n.k);
  const NBY = Object.fromEntries(NUTRIENTS.map((n) => [n.k, n]));

  /* ---------------- Porções caseiras ---------------- */
  // Regras por nome (sem acentos, minúsculas). A primeira que casar vale.
  const P = (label, g) => ({ label, g });
  const PORTION_RULES = [
    [/^ovo, de galinha, (inteiro|clara|gema)/, (n) => (/clara/.test(n) ? [P('clara', 33)] : /gema/.test(n) ? [P('gema', 17)] : [P('unidade', 50)])],
    [/^ovo, de codorna/, () => [P('unidade', 10)]],
    [/^arroz, .*cozido/, () => [P('colher de sopa cheia', 25), P('colher de servir', 45), P('escumadeira', 80)]],
    [/^feijao, .*cozido/, () => [P('concha média', 86), P('colher de sopa', 17)]],
    [/^(lentilha|grao-de-bico|ervilha), .*cozid/, () => [P('colher de sopa', 22), P('concha média', 80)]],
    [/^macarrao, .*cozido|^macarrao,/, () => [P('pegador', 110), P('prato raso', 220)]],
    [/^pao, trigo, frances/, () => [P('unidade', 50)]],
    [/^pao, trigo, forma|^pao, .*forma/, () => [P('fatia', 25)]],
    [/^pao, de queijo/, () => [P('unidade média', 40)]],
    [/^pao,/, () => [P('fatia', 30), P('unidade', 50)]],
    [/^biscoito,/, () => [P('unidade', 7)]],
    [/^tapioca|^beiju/, () => [P('unidade média', 70)]],
    [/^cuscuz/, () => [P('fatia', 135), P('colher de sopa', 30)]],
    [/^aveia/, () => [P('colher de sopa', 15)]],
    [/^granola/, () => [P('colher de sopa', 10)]],
    [/^farinha, de mandioca|^farofa/, () => [P('colher de sopa', 16)]],
    [/^batata, (doce|inglesa), .*(cozida|assada)|^batata, (doce|inglesa)/, () => [P('colher de sopa', 30), P('unidade média', 130)]],
    [/^batata, .*frita/, () => [P('porção pequena', 70)]],
    [/^mandioca, cozida|^mandioca/, () => [P('pedaço médio', 100), P('colher de sopa', 30)]],
    [/^banana, nanica|^banana, d.agua/, () => [P('unidade média', 86)]],
    [/^banana,/, () => [P('unidade média', 70)]],
    [/^maca,/, () => [P('unidade média', 130)]],
    [/^pera,/, () => [P('unidade média', 130)]],
    [/^laranja,/, () => [P('unidade média', 180)]],
    [/^tangerina|^mexerica/, () => [P('unidade média', 135)]],
    [/^mamao,/, () => [P('fatia média', 170)]],
    [/^melancia/, () => [P('fatia média', 200)]],
    [/^melao/, () => [P('fatia média', 115)]],
    [/^abacaxi, cru/, () => [P('fatia média', 75)]],
    [/^manga,/, () => [P('unidade média', 140)]],
    [/^abacate/, () => [P('colher de sopa', 30)]],
    [/^morango/, () => [P('unidade', 12)]],
    [/^uva,/, () => [P('cacho pequeno', 100), P('unidade', 5)]],
    [/^kiwi/, () => [P('unidade', 75)]],
    [/^goiaba/, () => [P('unidade média', 170)]],
    [/^leite, de vaca/, () => [P('copo (200 ml)', 206), P('xícara (240 ml)', 247)]],
    [/^leite, fermentado|^iogurte/, () => [P('pote', 170), P('copo (200 ml)', 200)]],
    [/^queijo, (parmesao)/, () => [P('colher de sopa', 10)]],
    [/^queijo, (minas|ricota|cottage)/, () => [P('fatia média', 30)]],
    [/^queijo,/, () => [P('fatia', 20)]],
    [/^requeijao/, () => [P('colher de sopa', 30)]],
    [/^creme de leite/, () => [P('colher de sopa', 15)]],
    [/^manteiga|^margarina/, () => [P('colher de chá', 5), P('colher de sopa', 10)]],
    [/^azeite|^oleo,/, () => [P('colher de sopa', 8), P('colher de chá', 3)]],
    [/^acucar,|^mel,/, () => [P('colher de chá', 5), P('colher de sopa', 12)]],
    [/^achocolatado/, () => [P('colher de sopa', 12)]],
    [/^cafe, infusao|^cafe,/, () => [P('xícara pequena (50 ml)', 50), P('xícara (150 ml)', 150)]],
    [/^cha,/, () => [P('xícara (200 ml)', 200)]],
    [/^suco,|^refresco|^vitamina/, () => [P('copo (240 ml)', 240)]],
    [/^refrigerante|^cerveja/, () => [P('lata (350 ml)', 350), P('copo (240 ml)', 240)]],
    [/^frango, peito/, () => [P('filé médio', 100)]],
    [/^frango, (coxa|sobrecoxa)/, () => [P('unidade', 90)]],
    [/^frango,/, () => [P('pedaço médio', 100)]],
    [/^carne, bovina, .*(moida)/, () => [P('colher de sopa', 25), P('porção média', 100)]],
    [/^carne, bovina|^carne, suina|^porco/, () => [P('bife médio', 100), P('fatia', 60)]],
    [/^(pescada|tilapia|salmao|merluza|sardinha|atum|bacalhau|peixe|corvina|cacao|pintado|tucunare|pescadinha)/, () => [P('filé médio', 120)]],
    [/^presunto|^mortadela|^salame|^peito de peru/, () => [P('fatia', 15)]],
    [/^linguica/, () => [P('gomo', 60)]],
    [/^salsicha/, () => [P('unidade', 50)]],
    [/^hamburguer/, () => [P('unidade', 90)]],
    [/^amendoim/, () => [P('colher de sopa', 17)]],
    [/^castanha|^noz|^amendoa|^macadamia|^pistache/, () => [P('unidade', 4), P('punhado (30 g)', 30)]],
    [/^alface/, () => [P('folha', 8), P('prato de sobremesa', 30)]],
    [/^tomate,/, () => [P('unidade média', 100), P('fatia', 15)]],
    [/^cenoura/, () => [P('colher de sopa ralada', 12), P('unidade média', 120)]],
    [/^brocolis|^couve-flor/, () => [P('ramo', 30), P('colher de sopa', 15)]],
    [/^cebola/, () => [P('colher de sopa', 15), P('unidade média', 100)]],
    [/^pepino/, () => [P('fatia', 10)]],
    [/^beterraba/, () => [P('colher de sopa', 15)]],
    [/^abobrinha|^chuchu|^abobora|^berinjela|^vagem|^couve|^espinafre|^repolho/, () => [P('colher de sopa', 20)]],
    [/^pizza/, () => [P('fatia', 110)]],
    [/^chocolate/, () => [P('quadradinho', 5), P('barra pequena (25 g)', 25)]],
    [/^sorvete/, () => [P('bola', 60)]],
  ];

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function portionsFor(name) {
    const n = norm(name);
    for (const [re, fn] of PORTION_RULES) if (re.test(n)) return fn(n);
    return [];
  }

  /* ---------------- TACO ---------------- */
  const T = global.TACO || { fields: [], cats: [], foods: [] };
  const TACO = T.foods.map((row) => {
    const [id, cat, name] = row;
    const n = {};
    T.fields.forEach((k, i) => { if (row[i + 3] != null) n[k] = row[i + 3]; });
    return { id: 't' + id, name, cat: T.cats[cat] || '', src: 'taco', n, portions: portionsFor(name), _n: norm(name) };
  });
  const TACO_BY = new Map(TACO.map((f) => [f.id, f]));

  /* ---------------- Alimentos do usuário ---------------- */
  // custom: [{id:'u...', name, brand?, n:{...por 100 g}, portions:[{label,g}], src:'user'|'off', code?}]
  let custom = [];
  let customBy = new Map();
  let extraPortions = {}; // { foodId: [{label,g}] } porções salvas pelo usuário
  let usage = {};         // { foodId: vezes usado } — sobe os mais usados na busca

  function setUserData(data) {
    custom = (data.custom || []).map((f) => Object.assign({}, f, { _n: norm(f.name + ' ' + (f.brand || '')) }));
    customBy = new Map(custom.map((f) => [f.id, f]));
    extraPortions = data.portions || {};
    usage = data.usage || {};
  }

  function get(id) {
    const f = TACO_BY.get(id) || customBy.get(id);
    if (!f) return null;
    const extra = extraPortions[id] || [];
    return Object.assign({}, f, { portions: [...extra, ...(f.portions || [])] });
  }

  /* ---------------- Busca ---------------- */
  const COOKABLE = new Set(['Cereais', 'Carnes', 'Peixes e frutos do mar', 'Leguminosas', 'Ovos']);
  const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'com', 'em', 'na', 'no']);
  // Versões "do dia a dia" de cada alimento sobem na busca (arroz → arroz cozido, não arroz carreteiro).
  const PREFERRED = [
    /^arroz, tipo 1, cozido/, /^arroz, integral, cozido/, /^feijao, carioca, cozido/,
    /^ovo, de galinha, inteiro, cozido/, /patinho, sem gordura, grelhado/, /^frango, peito, sem pele, grelhado/,
    /^leite, de vaca, integral$/, /^pao, trigo, frances/, /^batata, inglesa, cozida/, /^batata, doce, cozida/,
    /^banana, prata/, /^cafe, infusao/, /^macarrao, trigo, cru$/, /^alface, crespa/, /^tomate, com semente/,
    /^queijo, minas, frescal/, /^iogurte, natural$/, /^aveia, flocos/, /^azeite, de oliva/, /^acucar, refinado/,
    /^mandioca, cozida/, /^maca, fuji/, /^mamao, papaia/, /^laranja, pera, crua/, /^carne, bovina, acem, moido, cozido/,
    /^cuscuz, de milho, cozido/, /^tapioca, com manteiga/,
  ];
  function search(query, limit) {
    const q = norm(query).trim();
    if (!q) {
      // Sem texto: os mais usados.
      return Object.entries(usage).sort((a, b) => b[1] - a[1]).map(([id]) => get(id)).filter(Boolean).slice(0, limit || 30);
    }
    const tokens = q.split(/[\s,]+/).filter((t) => t && !STOP.has(t));
    if (!tokens.length) return [];
    const wantsRaw = tokens.includes('cru') || tokens.includes('crua');
    const out = [];
    for (const f of [...custom, ...TACO]) {
      const words = f._n.split(/[\s,/()-]+/);
      let score = 0, ok = true;
      for (const t of tokens) {
        const wi = words.findIndex((w) => w.startsWith(t));
        if (wi < 0) {
          if (f._n.includes(t)) { score += 1; continue; }
          ok = false; break;
        }
        score += wi === 0 ? 6 : wi < 3 ? 3 : 2;
      }
      if (!ok) continue;
      score += Math.min(10, (usage[f.id] || 0) * 2);
      if (f.src !== 'taco') score += 3;
      if (!wantsRaw && COOKABLE.has(f.cat) && /, crua?\b/.test(f._n)) score -= 3;
      if (f.src === 'taco' && PREFERRED.some((re) => re.test(f._n))) score += 4;
      if (f.src === 'taco' && !/^[^ ,]+,/.test(f._n)) score -= 1; // preparações ("Arroz carreteiro")
      score -= f._n.length / 40;
      out.push({ f, score });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit || 40).map((x) => get(x.f.id));
  }

  /* ---------------- Cálculo ---------------- */
  // Nutrientes de `grams` gramas do alimento.
  function scale(food, grams) {
    const r = {};
    const k = grams / 100;
    for (const key of NKEYS) if (food.n[key] != null) r[key] = food.n[key] * k;
    return r;
  }

  function add(acc, n) {
    for (const k in n) acc[k] = (acc[k] || 0) + n[k];
    return acc;
  }

  /* ---------------- Open Food Facts (on-line) ---------------- */
  const OFF = 'https://world.openfoodfacts.org';
  function fromOff(p) {
    const m = p.nutriments || {};
    const g = (k) => (m[k + '_100g'] != null && Number.isFinite(Number(m[k + '_100g'])) ? Number(m[k + '_100g']) : null);
    const mg = (k) => (g(k) != null ? g(k) * 1000 : null); // OFF guarda minerais em gramas
    const kcal = g('energy-kcal') != null ? g('energy-kcal') : g('energy') != null ? g('energy') / 4.184 : null;
    if (kcal == null) return null;
    const n = { kcal, p: g('proteins'), c: g('carbohydrates'), f: g('fat'), fib: g('fiber'), sat: g('saturated-fat'),
      na: mg('sodium'), chol: mg('cholesterol'), ca: mg('calcium'), fe: mg('iron'), k: mg('potassium'), vitC: mg('vitamin-c') };
    Object.keys(n).forEach((k) => { if (n[k] == null) delete n[k]; else n[k] = Math.round(n[k] * 100) / 100; });
    const portions = [];
    const sq = Number(p.serving_quantity);
    if (sq > 0) portions.push({ label: 'porção (' + (p.serving_size || sq + ' g') + ')', g: sq });
    return {
      id: 'o' + p.code, src: 'off', code: p.code,
      name: (p.product_name_pt || p.product_name || 'Produto ' + p.code).trim(),
      brand: (p.brands || '').split(',')[0].trim(),
      n, portions,
    };
  }
  const OFF_FIELDS = 'code,product_name,product_name_pt,brands,nutriments,serving_quantity,serving_size';
  async function searchOnline(query) {
    const url = `${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=25&fields=${OFF_FIELDS}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Open Food Facts respondeu ' + r.status);
    const j = await r.json();
    return (j.products || []).map(fromOff).filter(Boolean);
  }
  async function byBarcode(code) {
    const r = await fetch(`${OFF}/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`);
    if (!r.ok) return null;
    const j = await r.json();
    return j.status === 1 && j.product ? fromOff(Object.assign({ code }, j.product)) : null;
  }

  global.Foods = { NUTRIENTS, NKEYS, NBY, search, get, scale, add, setUserData, portionsFor, searchOnline, byBarcode, norm, count: TACO.length };
})(window);
