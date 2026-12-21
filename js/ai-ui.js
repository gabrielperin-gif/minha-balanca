/*
 * Tela "Falar o que comi": microfone (ou texto) → a pessoa lê, corrige e toca em
 * Calcular → IA (js/ai.js) → tabela para conferir → OK grava no diário.
 * A consulta nunca começa sozinha. Também cuida do quadro da chave no Perfil.
 * Carrega depois de js/today.js, que entrega o diálogo de alimentos em App.food.
 */
(function (global) {
  'use strict';

  const App = global.App;
  const $ = (s) => document.querySelector(s);
  const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '--' : n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const KEY_URL = 'https://aistudio.google.com/api-keys';

  /* ---------------- Voz ---------------- */
  const WebSpeech = global.SpeechRecognition || global.webkitSpeechRecognition;
  const canListen = Native.isApp || !!WebSpeech;
  let rec = null; // reconhecimento do navegador em andamento

  function listenWeb(onPartial) {
    return new Promise((resolve, reject) => {
      const r = new WebSpeech();
      rec = r;
      r.lang = 'pt-BR';
      r.interimResults = true;
      r.continuous = false;
      let text = '', error = null;
      r.onresult = (e) => {
        text = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim();
        onPartial(text);
      };
      r.onerror = (e) => { error = e.error; };
      r.onend = () => {
        rec = null;
        if (text) resolve(text);
        else if (error === 'not-allowed' || error === 'service-not-allowed') reject(new Error('O navegador não liberou o microfone. Permita nas configurações do site, ou use o microfone do teclado.'));
        else if (error && error !== 'no-speech' && error !== 'aborted') reject(new Error('O reconhecimento de voz falhou. Escreva, ou use o microfone do teclado.'));
        else reject(new Error('cancelado'));
      };
      r.start();
    });
  }
  const stopListening = () => { if (rec) { try { rec.abort(); } catch (e) { /* já parou */ } } };

  /* ---------------- Estado da tela ---------------- */
  let result = null; // { dishes, notes }
  let run = 0;       // descarta respostas de consultas antigas

  const statusEl = () => $('#aiStatus');
  function setStatus(html, cls) {
    const el = statusEl();
    el.hidden = !html;
    el.className = 'small' + (cls ? ' ' + cls : ' muted');
    el.innerHTML = html || '';
  }

  function open(text) {
    result = null;
    run++;
    setText(text || '');
    $('#aiMic').hidden = !canListen;
    $('#aiTip').hidden = canListen;
    $('#aiMeal').innerHTML = App.MEALS.map((m) => `<option value="${m.k}">${esc(m.label)}</option>`).join('');
    $('#aiMeal').value = App.food.meal();
    renderResult();
    setStatus('');
    App.food.showPane('ai');
    renderSetup();
    if (!MealAI.hasKey()) return;
    if (text) setStatus(REVIEW);
    else if (canListen) speak();
    else $('#aiText').focus();
  }

  const REVIEW = canListen
    ? 'Confira o texto. Você pode corrigir ou tocar em <b>🎤 Falar mais</b> para acrescentar. Quando estiver certo, toque em <b>Calcular</b>.'
    : 'Confira o texto e, quando estiver certo, toque em <b>Calcular</b>.';

  const micLabel = () => ($('#aiText').value.trim() ? '🎤 Falar mais' : '🎤 Falar');
  function textButtons() {
    if (!rec) $('#aiMic').textContent = micLabel();
    $('#aiClear').hidden = !$('#aiText').value;
  }
  function setText(text) {
    $('#aiText').value = text;
    textButtons();
  }
  // O texto mudou: a tabela calculada (ou em cálculo) já não vale para ele.
  function dropResult() {
    result = null;
    renderResult();
  }
  // Cada fala entra no fim do que já está escrito.
  function joinSpeech(base, said) {
    const b = base.trim();
    if (!b) return said;
    return b + (/[,.;:!?]$/.test(b) ? ' ' : ', ') + said;
  }

  async function speak() {
    if (rec) { try { rec.stop(); } catch (e) { /* já parou */ } return; } // segundo toque encerra
    const mic = $('#aiMic');
    const me = ++run;
    $('#aiCalc').disabled = false;
    const base = $('#aiText').value;
    const put = (said) => { dropResult(); setText(joinSpeech(base, said)); };
    try {
      let said;
      if (Native.isApp) said = await Native.voice.listen('O que você comeu, e quanto?');
      else {
        mic.textContent = '⏹ Parar';
        setStatus('Ouvindo… diga o que comeu e o peso.');
        said = await listenWeb((t) => { if (me === run) put(t); });
      }
      if (me !== run) return;
      put(said);
      setStatus(REVIEW);
    } catch (e) {
      if (me !== run) return;
      if (Native.isCancel(e)) setStatus('');
      else setStatus(esc(e && e.message ? e.message : e), 'warn-t');
    } finally {
      textButtons();
    }
  }

  async function calc() {
    const text = $('#aiText').value.trim();
    if (!text) { setStatus('Diga ou escreva o que você comeu.', 'warn-t'); return; }
    stopListening();
    const me = ++run;
    const btn = $('#aiCalc');
    btn.disabled = true;
    result = null;
    renderResult();
    setStatus('Calculando com a IA do Google…');
    try {
      const r = await MealAI.estimate(text);
      if (me !== run) return;
      App.log('IA (' + r.model + '): ' + JSON.stringify(r.dishes.map((d) => [d.name, Math.round(MealAI.totals(d).n.kcal)])));
      if (!r.dishes.length) { setStatus('Não entendi nenhuma comida nesse texto. Tente dizer o nome e a quantidade.', 'warn-t'); return; }
      result = r;
      setStatus('');
      renderResult();
    } catch (e) {
      if (me !== run) return;
      setStatus(esc(e.message), 'warn-t');
      if (e.code === 'key' || e.code === 'nokey') renderSetup(true);
    } finally {
      if (me === run) btn.disabled = false;
    }
  }

  /* ---------------- Resultado ---------------- */
  const active = () => (result ? result.dishes.filter((d) => MealAI.totals(d).g > 0) : []);

  function sumHTML(t) {
    const n = t.n;
    return `<div class="amt-kcal"><b>${fmt(n.kcal)}</b> kcal <span class="muted">· ${fmt(t.g)} g</span></div>
      <div class="macro-mini"><span>Proteína <b>${fmt(n.p, 1)}</b> g</span><span>Carboidrato <b>${fmt(n.c, 1)}</b> g</span><span>Gordura <b>${fmt(n.f, 1)}</b> g</span><span>Fibras <b>${fmt(n.fib, 1)}</b> g</span><span>Saturada <b>${fmt(n.sat, 1)}</b> g</span><span>Sódio <b>${fmt(n.na)}</b> mg</span></div>
      ${MealAI.mismatch(n) ? '<p class="small warn-t">As calorias não batem com os macros. É normal em bebida alcoólica; em comida, confira ou calcule de novo.</p>' : ''}`;
  }
  const partKcal = (x) => fmt((x.n.kcal * (x.now != null ? x.now : x.g)) / x.g);

  function renderResult() {
    const box = $('#aiResult');
    $('#aiFoot').hidden = !result;
    if (!result) { box.innerHTML = ''; return; }
    box.innerHTML = result.dishes.map((d, i) => `<div class="card ai-dish">
        <b>${esc(d.name)}</b>${d.stated ? '' : ' <span class="tag warn">peso estimado</span>'}
        <div class="ai-parts">
          ${d.parts.map((x, j) => `<label class="ai-part"><span>${esc(x.name)}</span><span class="ai-g"><input type="text" inputmode="decimal" data-part="${i}.${j}" value="${String(x.now != null ? x.now : x.g).replace('.', ',')}" aria-label="Gramas de ${esc(x.name)}"> g</span><span class="ai-k" data-k="${i}.${j}">${partKcal(x)} kcal</span></label>`).join('')}
        </div>
        <div data-sum="${i}">${sumHTML(MealAI.totals(d))}</div>
      </div>`).join('') +
      (result.notes.length ? `<div class="small muted ai-notes">${result.notes.map((t) => `<div>• ${esc(t)}</div>`).join('')}</div>` : '') +
      '<p class="small muted">É uma estimativa. Se algo estiver diferente, mude as gramas (0 tira o item).</p>';
    renderOk();
  }
  function renderOk() {
    const list = active();
    const kcal = list.reduce((s, d) => s + MealAI.totals(d).n.kcal, 0);
    const btn = $('#aiOk');
    btn.disabled = !list.length;
    btn.textContent = `OK, adicionar · ${fmt(kcal)} kcal`;
  }

  $('#aiResult').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-part]');
    if (!inp || !result) return;
    const [i, j] = inp.dataset.part.split('.').map(Number);
    const x = result.dishes[i].parts[j];
    const v = Number(inp.value.trim().replace(',', '.'));
    if (!Number.isFinite(v) || v < 0 || v > 5000) return; // ainda digitando
    x.now = v;
    $(`#aiResult [data-k="${i}.${j}"]`).textContent = partKcal(x) + ' kcal';
    $(`#aiResult [data-sum="${i}"]`).innerHTML = sumHTML(MealAI.totals(result.dishes[i]));
    renderOk();
  });

  $('#aiOk').addEventListener('click', () => {
    const list = active();
    if (!list.length) return;
    App.food.addEstimated($('#aiMeal').value, list.map((d) => {
      const t = MealAI.totals(d);
      const g = Math.round(t.g * 10) / 10;
      const n = {};
      for (const q of MealAI.NUTS) n[q] = Math.round((t.n[q] / g) * 100 * 100) / 100; // por 100 g
      return { name: d.name, g, n };
    }));
    result = null;
  });

  $('#aiText').addEventListener('input', () => {
    run++; // quem edita manda: para a escuta e descarta consulta em andamento
    stopListening();
    $('#aiCalc').disabled = false;
    setStatus('');
    dropResult();
    textButtons();
  });
  $('#aiClear').addEventListener('click', () => {
    setText('');
    $('#aiText').dispatchEvent(new Event('input'));
    $('#aiText').focus();
  });
  $('#aiMic').addEventListener('click', speak);
  $('#aiCalc').addEventListener('click', calc);
  $('#aiBack').addEventListener('click', () => { run++; stopListening(); App.food.showPane('search'); });
  $('#foodAi').addEventListener('click', () => open($('#foodQuery').value.trim()));
  $('#foodDialog').addEventListener('close', () => { run++; stopListening(); });

  /* ---------------- Chave ---------------- */
  const setupHTML = () => `
    <p class="small">Fale ou escreva o que comeu, e a IA do Google (Gemini) calcula calorias e macros. É <b>grátis</b>, com um limite de uso. Só precisa de uma chave sua, uma vez:</p>
    <ol class="steps small">
      <li>Abra <a href="${KEY_URL}" target="_blank" rel="noopener">aistudio.google.com/api-keys</a> e entre com sua conta Google.</li>
      <li>Toque em <b>Criar chave de API</b> e copie. Não precisa cadastrar cartão.</li>
      <li>Cole aqui:</li>
    </ol>
    <label>Chave da API <input type="password" data-ai-key autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Cole a chave"></label>
    <button class="btn primary" type="button" data-ai="save">Salvar chave</button>
    <p class="muted small" data-ai-msg></p>
    <p class="muted small">A chave fica guardada neste aparelho, fora do arquivo de backup do app e da planilha. O Google recebe só a descrição da refeição, nunca seu peso ou seus dados de saúde. No plano grátis, ele pode usar esse texto para melhorar os produtos dele.</p>`;

  function renderSetup(force) {
    const has = MealAI.hasKey();
    const need = !has || force === true;
    $('#aiSetup').hidden = !need;
    $('#aiSetup').innerHTML = need ? setupHTML() : '';
    $('#aiWork').hidden = !has;
    $('#aiKeyBody').innerHTML = has
      ? `<p class="small"><span class="tag ok">ligada</span> Em Diário → Adicionar, toque em <b>🎤 Falar o que comi</b>.</p>
         <div class="row gap wrap"><button class="btn ghost small danger" type="button" data-ai="remove">Remover a chave</button></div>`
      : setupHTML();
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ai]');
    if (!b) return;
    if (b.dataset.ai === 'remove') {
      if (!confirm('Remover a chave da IA deste aparelho? O que já está no diário continua.')) return;
      MealAI.clearKey();
      renderSetup();
      return;
    }
    const box = b.parentElement;
    const key = box.querySelector('[data-ai-key]').value.trim();
    const msg = box.querySelector('[data-ai-msg]');
    const say = (t) => { msg.textContent = t; msg.className = 'small warn-t'; };
    if (key.length < 20 || /\s/.test(key)) { say('Cole a chave inteira, sem espaços.'); return; }
    b.disabled = true; b.textContent = 'Conferindo…';
    try {
      await MealAI.testKey(key);
      MealAI.setKey(key);
      renderSetup();
      setStatus('');
      App.toast('Chave salva. Agora é só falar o que comeu.');
      if (!$('#foodAiPane').hidden && $('#aiText').value.trim()) setStatus(REVIEW);
    } catch (err) {
      say(err.message);
      b.disabled = false; b.textContent = 'Salvar chave';
    }
  });

  renderSetup();
})(window);
