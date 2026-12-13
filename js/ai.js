/*
 * Estimativa de refeições com a IA do Google (Gemini, plano grátis).
 *
 * "comi um x-salada artesanal de 200 g com bastante maionese" → pratos, cada um
 * dividido em partes com gramas e nutrientes. A tela (js/ai-ui.js) mostra tudo
 * para conferir antes de gravar.
 *
 *  - A chave é da própria pessoa (aistudio.google.com/api-keys). Fica numa
 *    entrada separada do armazenamento, FORA de `balanca:v1`: assim ela não
 *    entra no backup nem na planilha do Google. Nunca coloque uma chave no
 *    código: este repositório é público.
 *  - Só a descrição da refeição é enviada. Nada de peso, perfil ou saúde.
 */
(function (global) {
  'use strict';

  const KEY = 'minhasaude:geminiKey';
  const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
  // Os três têm plano grátis. Se o primeiro estiver no limite ou fora do ar, tenta o próximo.
  const MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
  const TIMEOUT = 45000;
  const NUTS = ['kcal', 'p', 'c', 'f', 'fib', 'sat', 'na'];

  const getKey = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  const setKey = (k) => localStorage.setItem(KEY, k.trim());
  const clearKey = () => localStorage.removeItem(KEY);

  const num = (d) => ({ type: 'number', description: d });
  const SCHEMA = {
    type: 'object',
    properties: {
      pratos: {
        type: 'array',
        description: 'Um item para cada prato, lanche ou bebida citado. Vazio se o texto não fala de comida.',
        items: {
          type: 'object',
          properties: {
            nome: { type: 'string', description: 'Nome curto do prato, sem o peso. Ex.: X-salada artesanal com bastante maionese' },
            gramas: num('Peso total do prato em gramas (ou ml)'),
            peso_informado: { type: 'boolean', description: 'true se a pessoa disse o peso ou o volume; false se foi estimado' },
            partes: {
              type: 'array',
              description: 'Ingredientes principais. Um alimento simples tem uma parte só.',
              items: {
                type: 'object',
                properties: {
                  nome: { type: 'string' },
                  gramas: num('Gramas desta parte no prato'),
                  kcal: num('Calorias desta parte'),
                  proteina_g: num('Proteína desta parte, em g'),
                  carboidrato_g: num('Carboidrato desta parte, em g'),
                  gordura_g: num('Gordura total desta parte, em g'),
                  fibra_g: num('Fibras desta parte, em g'),
                  saturada_g: num('Gordura saturada desta parte, em g'),
                  sodio_mg: num('Sódio desta parte, em mg'),
                },
                required: ['nome', 'gramas', 'kcal', 'proteina_g', 'carboidrato_g', 'gordura_g', 'fibra_g', 'saturada_g', 'sodio_mg'],
              },
            },
          },
          required: ['nome', 'gramas', 'peso_informado', 'partes'],
        },
      },
      suposicoes: {
        type: 'array', items: { type: 'string' },
        description: 'Até 3 frases curtas com o que foi suposto e mais muda o resultado. Ex.: Considerei 30 g de maionese.',
      },
    },
    required: ['pratos', 'suposicoes'],
  };

  const SYSTEM = [
    'Você é nutricionista no Brasil e estima os nutrientes de refeições descritas em português falado.',
    'O texto pode vir de reconhecimento de voz, com erros de transcrição: interprete pelo sentido.',
    'Separe cada prato nos ingredientes principais, com o peso de cada um no prato pronto para comer.',
    'Se a pessoa informou o peso de um prato, a soma das partes tem que ser igual a esse peso. Se o peso informado é de um ingrediente (ex.: "hambúrguer com 200 g de carne"), use-o nesse ingrediente.',
    'Se não informou o peso, use a porção usual no Brasil e marque peso_informado como false.',
    'Leve em conta o preparo e as quantidades ditas (frito, bastante maionese, sem queijo). Não esqueça óleo, manteiga, molhos e açúcar que o preparo normalmente leva.',
    'Use valores de tabelas brasileiras (TACO, TBCA) ou do fabricante. Os valores são da quantidade de cada parte, e não por 100 g.',
    'As calorias de cada parte devem bater com 4 kcal por g de proteína e de carboidrato e 9 kcal por g de gordura (bebida alcoólica tem também 7 kcal por g de álcool).',
    'Se o texto não fala de comida ou bebida, devolva a lista de pratos vazia.',
  ].join('\n');

  class AIError extends Error {
    constructor(message, code) { super(message); this.code = code; }
  }

  async function request(path, opts, key) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT);
    let res;
    try {
      res = await fetch(BASE + path, Object.assign({ signal: ctl.signal, cache: 'no-store' }, opts, {
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      }));
      const body = await res.json().catch(() => null);
      if (res.ok) return body;
      const err = (body && body.error) || {};
      const reason = (err.details || []).map((d) => d.reason).filter(Boolean)[0] || '';
      if (/API_KEY/.test(reason) || /api key/i.test(err.message || '') || res.status === 401) {
        throw new AIError('O Google não aceitou a chave. Confira se ela foi copiada inteira ou crie outra.', 'key');
      }
      if (res.status === 429) throw new AIError('O limite grátis do Google foi atingido. Espere um minuto e tente de novo; se continuar, só amanhã.', 'limit');
      if (/VERIFICATION/.test(reason) || /must be verified/i.test(err.message || '')) {
        throw new AIError('O Google pede para verificar seu projeto antes de usar o plano grátis. Abra aistudio.google.com/projects, toque em "Verify project" e siga com o celular.', 'verify');
      }
      if (res.status === 403) throw new AIError('O Google recusou o acesso: ' + (err.message || 'sem permissão'), 'denied');
      if (res.status === 404 || res.status >= 500) throw new AIError('A IA do Google está fora do ar agora. Tente de novo daqui a pouco.', 'down');
      throw new AIError('A IA do Google devolveu um erro: ' + (err.message || res.status), 'other');
    } catch (e) {
      if (e instanceof AIError) throw e;
      if (e && e.name === 'AbortError') throw new AIError('A IA demorou demais para responder. Tente de novo.', 'timeout');
      throw new AIError('Não consegui falar com o Google. Confira a internet.', 'net');
    } finally {
      clearTimeout(t);
    }
  }

  // Confere a chave sem gastar uma consulta.
  const testKey = (key) => request(MODELS[0], { method: 'GET' }, key.trim());

  const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

  // JSON da IA → [{name, stated, parts:[{name, g, n:{...da parte}}]}], já conferido.
  function clean(raw) {
    const dishes = [];
    for (const d of (raw && Array.isArray(raw.pratos) ? raw.pratos : []).slice(0, 12)) {
      let parts = (Array.isArray(d.partes) ? d.partes : []).map((x) => ({
        name: String(x.nome || '').trim() || 'Ingrediente',
        g: pos(x.gramas),
        n: { kcal: pos(x.kcal), p: pos(x.proteina_g), c: pos(x.carboidrato_g), f: pos(x.gordura_g), fib: pos(x.fibra_g), sat: pos(x.saturada_g), na: pos(x.sodio_mg) },
      })).filter((x) => x.g > 0);
      if (!parts.length) continue;
      // A soma das partes tem que dar o peso do prato: se não der, ajusta todas na mesma proporção.
      const sum = parts.reduce((s, x) => s + x.g, 0);
      const total = pos(d.gramas) || sum;
      const k = Math.abs(total / sum - 1) > 0.02 ? total / sum : 1;
      parts = parts.map((x) => ({ name: x.name, g: Math.round(x.g * k * 10) / 10, n: Object.fromEntries(NUTS.map((q) => [q, x.n[q] * k])) }));
      dishes.push({ name: String(d.nome || '').trim() || 'Refeição', stated: !!d.peso_informado, parts });
    }
    const notes = (raw && Array.isArray(raw.suposicoes) ? raw.suposicoes : []).map(String).filter(Boolean).slice(0, 3);
    return { dishes, notes };
  }

  // Soma as partes de um prato, com as gramas que a pessoa ajustou (parts[i].now).
  function totals(dish) {
    const t = { g: 0, n: Object.fromEntries(NUTS.map((q) => [q, 0])) };
    for (const x of dish.parts) {
      const g = x.now != null ? x.now : x.g;
      t.g += g;
      for (const q of NUTS) t.n[q] += (x.n[q] * g) / x.g;
    }
    return t;
  }

  // As calorias batem com os macros? (Bebida alcoólica fica acima, e é normal.)
  function mismatch(n) {
    const calc = 4 * n.p + 4 * n.c + 9 * n.f;
    return Math.abs(n.kcal - calc) > Math.max(40, calc * 0.25);
  }

  async function estimate(text) {
    const key = getKey();
    if (!key) throw new AIError('Falta a chave da IA.', 'nokey');
    if (navigator.onLine === false) throw new AIError('Sem internet agora. A IA precisa de conexão.', 'net');
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: String(text).slice(0, 1500) }] }],
      generationConfig: {
        thinkingConfig: { thinkingLevel: 'LOW' },
        responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: SCHEMA } },
      },
    });
    let last;
    for (const model of MODELS) {
      try {
        const res = await request(model + ':generateContent', { method: 'POST', body }, key);
        const cand = (res && res.candidates && res.candidates[0]) || {};
        const out = ((cand.content && cand.content.parts) || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
        let raw;
        try { raw = JSON.parse(out); } catch (e) { throw new AIError('A resposta da IA veio incompleta. Tente de novo.', 'format'); }
        return Object.assign(clean(raw), { model });
      } catch (e) {
        last = e;
        if (!['limit', 'down', 'format'].includes(e.code)) throw e;
      }
    }
    throw last;
  }

  global.MealAI = { hasKey: () => !!getKey(), setKey, clearKey, testKey, estimate, totals, mismatch, _clean: clean, NUTS };
})(window);
