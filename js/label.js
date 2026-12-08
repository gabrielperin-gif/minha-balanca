/*
 * Lê a tabela nutricional brasileira a partir do texto reconhecido na foto
 * (ML Kit, palavra por palavra com a posição de cada uma).
 *
 * Entende os dois modelos da Anvisa:
 *  - novo (RDC 429/2020): colunas "100 g | porção | %VD";
 *  - antigo: "Quantidade por porção | %VD".
 * Devolve os valores por porção e por 100 g, e avisos quando algo parece
 * errado. O usuário sempre confere antes de salvar.
 */
(function (global) {
  'use strict';

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  const FIELDS = [
    { k: 'kcal', re: /valor energ|energia|caloria/ },
    { k: 'c', re: /carboidrato|hidratos? de carbono/ },
    { k: 'p', re: /proteina/ },
    { k: 'sat', re: /saturad/, not: /insaturad|mono|poli/ },
    { k: 'f', re: /gorduras? tota|gordura total|lipidios? tota|^gorduras?\b|^lipidios?\b/, not: /saturad|trans|mono|poli|insaturad/ },
    { k: 'fib', re: /fibra/ },
    { k: 'na', re: /sodio/ },
  ];

  /* ---------- Palavras → linhas ---------- */
  function rowsOf(ocr) {
    const words = (ocr.words || []).filter((w) => w && w.t && String(w.t).trim());
    if (!words.length) {
      // Sem posições (ex.: só texto): cada linha do texto é uma linha da tabela.
      return String(ocr.text || '').split(/\n/).map((l) => ({ words: l.split(/\s+/).filter(Boolean).map((t, i) => ({ t, x: i * 10, w: 8 })), text: l }));
    }
    const ws = words.map((w) => Object.assign({}, w, { cy: w.y + w.h / 2 })).sort((a, b) => a.cy - b.cy);
    const rows = [];
    for (const w of ws) {
      let best = null, bd = Infinity;
      for (const r of rows) {
        const d = Math.abs(r.cy - w.cy);
        if (d < 0.55 * Math.max(r.h, w.h) && d < bd) { best = r; bd = d; }
      }
      if (best) {
        best.words.push(w);
        best.cy = best.words.reduce((s, x) => s + x.cy, 0) / best.words.length;
        best.h = Math.max(best.h, w.h);
      } else rows.push({ cy: w.cy, h: w.h, words: [w] });
    }
    rows.forEach((r) => { r.words.sort((a, b) => a.x - b.x); r.text = r.words.map((w) => w.t).join(' '); });
    return rows.sort((a, b) => a.cy - b.cy);
  }

  /* ---------- Números ---------- */
  // Corrige confusões comuns do OCR em números: O→0, l/I→1, S→5.
  function fixDigits(t) {
    if (!/\d/.test(t)) return t;
    return t.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/(?<=\d)S|S(?=\d)/g, '5');
  }
  // Tokens numéricos de uma linha (com posição), sem %VD e sem kJ.
  function numbersOf(row) {
    const out = [];
    const ws = row.words;
    for (let i = 0; i < ws.length; i++) {
      let t = fixDigits(String(ws[i].t).trim());
      const next = ws[i + 1] ? norm(ws[i + 1].t) : '';
      if (/%/.test(t) || next === '%' || /^%/.test(next)) continue; // %VD
      if (/kj/i.test(t) || /^kj/.test(next)) continue;               // energia em kJ
      const m = t.match(/^[<≤~]?(\d+(?:[.,]\d+)?)(g|mg|mcg|µg|kcal|ml)?[*)]*$/i);
      if (!m) {
        if (/^(zero|0)$/i.test(t)) out.push({ v: 0, x: ws[i].x + (ws[i].w || 0) / 2 });
        continue;
      }
      // Números colados ao rótulo, como "(g)", não existem; "100 g" do cabeçalho é tratado à parte.
      const v = Number(m[1].replace(',', '.'));
      if (Number.isFinite(v)) out.push({ v, x: ws[i].x + (ws[i].w || 0) / 2, unit: (m[2] || (/^(g|mg|kcal|ml)$/.test(next) ? next : '')).toLowerCase() });
    }
    return out;
  }

  /* ---------- Leitura ---------- */
  function parse(ocr) {
    const rows = rowsOf(ocr);
    const full = norm(rows.map((r) => r.text).join('\n'));
    const warnings = [];

    // Porção: "Porção: 30 g (2 biscoitos)" ou "Porção de 200 ml (1 copo)".
    let portion = null, portionName = '';
    const raw = rows.map((r) => r.text).join('\n');
    const pm = raw.match(/por[cç][aã]o\s*(?:de|:|=)?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\b\s*(?:\(([^)\n]{1,40})\))?/i);
    if (pm) {
      portion = Number(pm[1].replace(',', '.'));
      if (pm[3]) portionName = pm[3].trim();
    }

    // Cabeçalho do modelo novo: "100 g | 30 g | %VD".
    let col100 = null, colPortion = null, isNew = false;
    for (const r of rows) {
      const n = norm(r.text);
      if (!/100\s*(g|ml)/.test(n) || /porcao.*por embalagem/.test(n)) continue;
      const nums = numbersOf(r);
      const i100 = nums.findIndex((x) => x.v === 100);
      if (i100 < 0) continue;
      isNew = true;
      col100 = nums[i100].x;
      const other = nums.find((x, i) => i !== i100 && x.v > 0);
      if (other) { colPortion = other.x; if (!portion) portion = other.v; }
      break;
    }
    if (!isNew && /100\s*(g|ml)/.test(full) && /%\s*vd|vd\s*\*/.test(full) && /porcao/.test(full)) isNew = true;

    const per100 = {}, perPortion = {};
    let pendingField = null;
    for (const r of rows) {
      const n = norm(r.text);
      let field = null;
      for (const f of FIELDS) if (f.re.test(n) && !(f.not && f.not.test(n))) { field = f.k; break; }
      let nums = numbersOf(r);
      // Linha só com números logo depois de um rótulo sem números: o OCR quebrou a linha em duas.
      if (!field && pendingField && nums.length) field = pendingField;
      if (field && !nums.length) { pendingField = field; continue; }
      pendingField = null;
      if (!field || !nums.length) continue;
      if (field === 'kcal') {
        // Modelo antigo: "120 kcal = 504 kJ".
        const k = nums.filter((x) => x.unit === 'kcal');
        if (k.length) nums = k.concat(nums.filter((x) => x.unit !== 'kcal' && !k.includes(x)));
      }
      if (per100[field] != null || perPortion[field] != null) continue; // primeira ocorrência vale
      if (isNew) {
        if (col100 != null && colPortion != null) {
          // Encaixa cada número na coluna mais próxima.
          for (const x of nums) {
            const d100 = Math.abs(x.x - col100), dP = Math.abs(x.x - colPortion);
            if (d100 <= dP && per100[field] == null) per100[field] = x.v;
            else if (dP < d100 && perPortion[field] == null) perPortion[field] = x.v;
          }
        } else {
          if (nums[0]) per100[field] = nums[0].v;
          if (nums[1]) perPortion[field] = nums[1].v;
        }
      } else {
        perPortion[field] = nums[0].v;
      }
    }

    // Completa uma coluna pela outra quando dá.
    if (portion) {
      for (const k of Object.keys(per100)) if (perPortion[k] == null) perPortion[k] = round(per100[k] * portion / 100);
      for (const k of Object.keys(perPortion)) if (per100[k] == null) per100[k] = round(perPortion[k] * 100 / portion);
    }
    const base = Object.keys(perPortion).length ? perPortion : per100;
    const found = Object.keys(base).length;

    // Conferências
    if (!found) warnings.push('Não encontrei a tabela nutricional na foto. Tente de novo, mais perto e sem reflexo.');
    else {
      if (base.kcal == null) warnings.push('Não achei o valor energético (kcal).');
      if (!portion && isNew) warnings.push('Não achei o tamanho da porção; confira.');
      if (!portion && !isNew) warnings.push('Não achei o tamanho da porção. Informe quantos gramas tem a porção da embalagem.');
      const est = 4 * (base.p || 0) + 4 * (base.c || 0) + 9 * (base.f || 0);
      if (base.kcal != null && est > 20 && Math.abs(est - base.kcal) / Math.max(est, base.kcal) > 0.3) {
        warnings.push(`As calorias (${base.kcal}) não batem com os macros (≈${Math.round(est)} kcal). Algum número pode ter sido lido errado.`);
      }
      if (portion && Object.keys(per100).length && Object.keys(perPortion).length) {
        for (const k of ['kcal', 'c', 'p', 'f']) {
          const a = per100[k], b = perPortion[k];
          if (a > 5 && b != null && Math.abs(a * portion / 100 - b) / a > 0.25) {
            warnings.push('As colunas "100 g" e "porção" não batem entre si; confira os números.');
            break;
          }
        }
      }
    }
    return { portion, portionName, per100, perPortion, isNew, found, warnings };
  }

  const round = (v) => Math.round(v * 10) / 10;

  global.Label = { parse, rowsOf, numbersOf };
})(typeof window !== 'undefined' ? window : globalThis);
