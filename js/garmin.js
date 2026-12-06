/*
 * Importação de dados do Garmin Connect.
 *
 * O Garmin não oferece API para uso pessoal, então os dados entram por arquivo:
 *  - o ZIP da exportação oficial (garmin.com → Conta → Gerenciamento de dados →
 *    Exportar dados), lido aqui mesmo no celular, sem enviar nada a lugar nenhum;
 *  - ou o JSON gerado pelo script opcional tools/garmin_sync.py.
 *
 * O formato desses arquivos não é documentado e muda com o tempo. Por isso o
 * leitor não depende de nomes de arquivo: ele percorre todo JSON e reconhece
 * cada registro pelos campos que tem (totalSteps → resumo do dia,
 * deepSleepSeconds → sono, activityId → atividade, etc.). Assim aceita tanto a
 * exportação quanto as respostas da API que o script salva.
 *
 * Formato guardado no app:
 *   days: { 'AAAA-MM-DD': { steps, stepGoal, kcalTotal, kcalActive, kcalBmr,
 *            restingHr, minHr, maxHr, modMin, vigMin, distance, floors,
 *            stress, bbHigh, bbLow, bbCharged, bbDrained, spo2, respiration,
 *            hrv, hrvStatus, vo2max, readiness,
 *            sleep: { total, deep, light, rem, awake, score, start, end } } }
 *   activities: [{ id, ts, type, name, dur(s), dist(m), kcal, avgHr, maxHr }]
 */
(function (global) {
  'use strict';

  /* ---------------- ZIP (leitura parcial, sem bibliotecas) ---------------- */

  const u64 = (dv, o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;
  const sliceView = async (file, a, b) => new DataView(await file.slice(a, b).arrayBuffer());

  async function zipEntries(file) {
    const size = file.size;
    const tailLen = Math.min(size, 65536 + 22 + 20);
    const tail = await sliceView(file, size - tailLen, size);
    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('O arquivo não parece ser um ZIP.');
    let count = tail.getUint16(eocd + 10, true);
    let cdSize = tail.getUint32(eocd + 12, true);
    let cdOff = tail.getUint32(eocd + 16, true);
    // ZIP64 (exportações grandes, acima de 4 GB ou com muitos arquivos)
    if ((cdOff === 0xffffffff || count === 0xffff || cdSize === 0xffffffff) && eocd >= 20 &&
        tail.getUint32(eocd - 20, true) === 0x07064b50) {
      const z64 = u64(tail, eocd - 20 + 8);
      const z = await sliceView(file, z64, z64 + 56);
      if (z.getUint32(0, true) === 0x06064b50) {
        count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
      }
    }
    const cd = await sliceView(file, cdOff, cdOff + cdSize);
    const dec = new TextDecoder();
    const out = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.byteLength; i++) {
      if (cd.getUint32(p, true) !== 0x02014b50) break;
      const method = cd.getUint16(p + 10, true);
      let csize = cd.getUint32(p + 20, true);
      let usize = cd.getUint32(p + 24, true);
      const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
      let off = cd.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
      let x = p + 46 + nlen;
      const xend = x + xlen;
      while (x + 4 <= xend) {
        const id = cd.getUint16(x, true), sz = cd.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
          if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
          if (off === 0xffffffff) { off = u64(cd, q); q += 8; }
        }
        x += 4 + sz;
      }
      out.push({ name, method, csize, usize, off });
      p = xend + clen;
    }
    return out;
  }

  async function zipText(file, e) {
    const h = await sliceView(file, e.off, e.off + 30);
    if (h.getUint32(0, true) !== 0x04034b50) throw new Error('ZIP corrompido');
    const start = e.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const blob = file.slice(start, start + e.csize);
    if (e.method === 0) return blob.text();
    if (e.method === 8) {
      if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não descompacta ZIP. Atualize o Chrome.');
      return new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    throw new Error('Compressão não suportada');
  }

  /* ---------------- Utilidades ---------------- */

  const pad = (n) => String(n).padStart(2, '0');
  const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  function dateKey(v) {
    if (v == null) return null;
    if (typeof v === 'object') v = v.date || v.calendarDate || null;
    if (v == null) return null;
    if (typeof v === 'number') return localKey(new Date(v));
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : null;
  }

  // Garmin usa -1 / -2 para "sem dado".
  const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n >= 0 ? n : null; };
  const pos = (v) => { const n = num(v); return n ? n : null; };
  const first = (...vals) => { for (const v of vals) if (v != null) return v; return null; };

  // Instante: número = epoch ms; texto sem fuso = hora local (ou GMT, se gmt=true).
  function instant(v, gmt) {
    if (v == null) return null;
    if (typeof v === 'number') return v > 1e11 ? v : v * 1000;
    let s = String(v).trim().replace(' ', 'T');
    if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
    if (gmt && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }

  function typeKey(t) {
    if (!t) return 'other';
    if (typeof t === 'string') return t;
    return t.typeKey || t.key || 'other';
  }

  /* ---------------- Reconhecimento dos registros ---------------- */

  function parseDaily(o) {
    const stressTotal = o.allDayStress && Array.isArray(o.allDayStress.aggregatorList)
      ? (o.allDayStress.aggregatorList.find((a) => a.type === 'TOTAL') || {}).averageStressLevel : null;
    const bbList = o.bodyBattery && Array.isArray(o.bodyBattery.bodyBatteryStatList) ? o.bodyBattery.bodyBatteryStatList : [];
    const bbStat = (type) => (bbList.find((s) => s.bodyBatteryStatType === type) || {}).statsValue;
    const floorsM = num(o.floorsAscendedInMeters);
    return {
      steps: num(o.totalSteps),
      stepGoal: pos(o.dailyStepGoal),
      kcalTotal: pos(o.totalKilocalories),
      kcalActive: num(o.activeKilocalories),
      kcalBmr: pos(o.bmrKilocalories),
      restingHr: pos(first(o.restingHeartRate, o.currentDayRestingHeartRate)),
      minHr: pos(o.minHeartRate),
      maxHr: pos(o.maxHeartRate),
      modMin: num(o.moderateIntensityMinutes),
      vigMin: num(o.vigorousIntensityMinutes),
      distance: num(o.totalDistanceMeters),
      floors: num(first(o.floorsAscended, floorsM != null ? floorsM / 3 : null)),
      stress: num(first(o.averageStressLevel, stressTotal)),
      bbHigh: pos(first(o.bodyBatteryHighestValue, bbStat('HIGHEST'))),
      bbLow: num(first(o.bodyBatteryLowestValue, bbStat('LOWEST'))),
      bbCharged: num(first(o.bodyBatteryChargedValue, o.bodyBattery && o.bodyBattery.chargedValue)),
      bbDrained: num(first(o.bodyBatteryDrainedValue, o.bodyBattery && o.bodyBattery.drainedValue)),
      spo2: pos(first(o.averageSpo2Value, o.averageSpo2, o.averageSpO2)),
      respiration: pos(first(o.avgWakingRespirationValue, o.respiration && o.respiration.avgWakingRespirationValue)),
    };
  }

  function parseSleep(o) {
    const deep = num(o.deepSleepSeconds) || 0;
    const light = num(o.lightSleepSeconds) || 0;
    const rem = num(o.remSleepSeconds) || 0;
    const total = deep + light + rem || num(o.sleepTimeSeconds) || 0;
    if (total < 1800) return null; // menos de 30 min: cochilo ou relógio fora do pulso
    const sc = o.sleepScores || {};
    return {
      total, deep, light, rem,
      awake: num(o.awakeSleepSeconds) || 0,
      score: pos(first(sc.overall && sc.overall.value, sc.overallScore, sc.overallSleepScore,
        o.overallSleepScore && o.overallSleepScore.value, o.sleepScore)),
      start: instant(first(o.sleepStartTimestampGMT, o.sleepStartTimestampGmt), true),
      end: instant(first(o.sleepEndTimestampGMT, o.sleepEndTimestampGmt), true),
    };
  }

  function parseActivity(o, fromExport) {
    let ts = null;
    if (typeof o.startTimeGmt === 'number') ts = o.startTimeGmt;
    else if (typeof o.beginTimestamp === 'number') ts = o.beginTimestamp;
    else if (typeof o.startTimeLocal === 'string') ts = instant(o.startTimeLocal, false);
    else if (o.startTimeGMT || o.startTimeGmt) ts = instant(o.startTimeGMT || o.startTimeGmt, true);
    else if (typeof o.startTimeLocal === 'number') ts = o.startTimeLocal + new Date(o.startTimeLocal).getTimezoneOffset() * 60000;
    if (!ts) return null;
    let dur = num(first(o.duration, o.elapsedDuration, o.movingDuration));
    let dist = num(o.distance);
    // Na exportação a duração vem em milissegundos e a distância em centímetros.
    if (fromExport) {
      if (dur != null) dur /= 1000;
      if (dist != null) dist /= 100;
    }
    if (dur != null && dist && dist / dur > 40) dist /= 100; // >144 km/h: estava em cm
    return {
      id: String(o.activityId),
      ts,
      type: typeKey(first(o.activityType, o.activityTypeDTO, o.sportType)),
      name: o.activityName || o.name || '',
      dur: dur || null,
      dist: dist || null,
      kcal: pos(o.calories),
      avgHr: pos(first(o.averageHR, o.avgHr, o.averageHr)),
      maxHr: pos(first(o.maxHR, o.maxHr)),
    };
  }

  function emptyStore() { return { days: {}, activities: [], importedAt: 0 }; }

  // Percorre o JSON e coleta o que reconhece em `acc`.
  function collect(json, fileName, acc) {
    const fromExportFile = /summarizedActivities/i.test(fileName);
    const readinessFile = /readiness/i.test(fileName);
    const day = (k) => (acc.days[k] = acc.days[k] || {});

    function visit(o, parentKey, depth, fromExport) {
      if (depth > 6 || o == null || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach((x) => visit(x, parentKey, depth + 1, fromExport)); return; }
      if (parentKey === 'cycling') return; // VO2máx de ciclismo: usamos o geral
      const cd = dateKey(first(o.calendarDate, o.summaryDate));

      if ('totalSteps' in o || (cd && 'restingHeartRate' in o && 'totalKilocalories' in o)) {
        if (cd) Object.assign(day(cd), clean(parseDaily(o)));
        return;
      }
      if ('deepSleepSeconds' in o) {
        const s = cd && parseSleep(o);
        if (s) day(cd).sleep = s;
        return;
      }
      if (o.activityId != null && (o.activityType || o.activityTypeDTO || o.sportType)) {
        const a = parseActivity(o, fromExport);
        if (a) acc.activitiesRaw.push({ a, fromExport, kcal: a.kcal });
        return;
      }
      if (cd && ('vo2MaxPreciseValue' in o || 'vo2MaxValue' in o)) {
        const v = pos(first(o.vo2MaxPreciseValue, o.vo2MaxValue));
        if (v) day(cd).vo2max = Math.round(v * 10) / 10;
        return;
      }
      if (cd && ('lastNightAvg' in o || 'hrvValue' in o)) {
        const v = pos(first(o.lastNightAvg, o.hrvValue));
        if (v) { day(cd).hrv = v; if (o.status) day(cd).hrvStatus = String(o.status); }
        return;
      }
      if (cd && (readinessFile || /readiness/i.test(parentKey)) && 'score' in o) {
        const v = num(o.score);
        if (v != null) day(cd).readiness = v;
        return;
      }
      for (const k in o) {
        if (o[k] && typeof o[k] === 'object') {
          visit(o[k], k, depth + 1, fromExport || k === 'summarizedActivitiesExport');
        }
      }
    }
    visit(json, '', 0, fromExportFile);
  }

  function clean(o) {
    const r = {};
    for (const k in o) if (o[k] != null) r[k] = o[k];
    return r;
  }

  // Na exportação as calorias das atividades às vezes vêm em quilojoules.
  // Decide pela mediana de kcal/hora: acima de 1000 é kJ.
  function finishActivities(acc) {
    const exp = acc.activitiesRaw.filter((x) => x.fromExport && x.a.kcal && x.a.dur > 300);
    if (exp.length) {
      const rates = exp.map((x) => x.a.kcal / (x.a.dur / 3600)).sort((a, b) => a - b);
      const median = rates[Math.floor(rates.length / 2)];
      if (median > 1000) acc.activitiesRaw.forEach((x) => { if (x.fromExport && x.a.kcal) x.a.kcal /= 4.184; });
    }
    acc.activities = acc.activitiesRaw.map((x) => {
      if (x.a.kcal) x.a.kcal = Math.round(x.a.kcal);
      return clean(x.a);
    });
    delete acc.activitiesRaw;
  }

  /**
   * Lê arquivos escolhidos pelo usuário (ZIP da exportação e/ou JSON).
   * @param {File[]} files
   * @param {(msg:string)=>void} progress
   */
  async function parseFiles(files, progress) {
    const acc = { days: {}, activitiesRaw: [] };
    let read = 0, skipped = 0;
    for (const file of files) {
      const isZip = /\.zip$/i.test(file.name) || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
      if (isZip) {
        const entries = (await zipEntries(file)).filter((e) =>
          /\.json$/i.test(e.name) && e.usize < 80 * 1024 * 1024 && !/Uploaded-Files|\/\._/i.test(e.name));
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          progress && progress(`Lendo ${i + 1} de ${entries.length} arquivos do ZIP…`);
          try { collect(JSON.parse(await zipText(file, e)), e.name, acc); read++; }
          catch (err) { skipped++; }
        }
      } else {
        progress && progress(`Lendo ${file.name}…`);
        try { collect(JSON.parse(await file.text()), file.name, acc); read++; }
        catch (err) { skipped++; }
      }
    }
    finishActivities(acc);
    // Dias sem nada útil (relógio fora do pulso) não interessam.
    for (const k of Object.keys(acc.days)) {
      const d = acc.days[k];
      const useful = d.steps || d.restingHr || d.sleep || d.hrv || d.vo2max || d.stress != null;
      if (!useful) delete acc.days[k];
    }
    return { data: acc, read, skipped };
  }

  // Junta o que foi lido ao que já estava salvo (o mais novo vence, campo a campo).
  function merge(store, incoming) {
    const out = store && store.days ? store : emptyStore();
    let newDays = 0;
    for (const [k, d] of Object.entries(incoming.days || {})) {
      if (!out.days[k]) { out.days[k] = {}; newDays++; }
      const cur = out.days[k];
      const { sleep, ...rest } = d;
      Object.assign(cur, clean(rest));
      // Sono: junta campo a campo (o Health Connect não traz a nota do sono do Garmin).
      if (sleep) cur.sleep = Object.assign({}, cur.sleep, clean(sleep));
    }
    // Atividades: mesma id, ou mesmo horário (±2 min) vindo de outra fonte, é a mesma atividade.
    const list = (out.activities || []).slice();
    const byId = new Map(list.map((a) => [a.id, a]));
    let newActs = 0;
    for (const a of incoming.activities || []) {
      let ex = byId.get(a.id);
      if (ex) { Object.assign(ex, clean(a)); continue; }
      ex = list.find((x) => Math.abs(x.ts - a.ts) < 120000);
      if (ex) {
        // Outra fonte: só completa o que falta (mantém nome e tipo que já existiam).
        for (const k in a) if ((ex[k] == null || ex[k] === '') && a[k] != null && a[k] !== '' && k !== 'id') ex[k] = a[k];
        if (ex.type === 'other' && a.type && a.type !== 'other') ex.type = a.type;
        continue;
      }
      const copy = clean(a);
      list.push(copy);
      byId.set(copy.id, copy);
      newActs++;
    }
    out.activities = list.sort((a, b) => a.ts - b.ts);
    out.importedAt = Date.now();
    return { store: out, newDays, newActs };
  }

  function normalize(h) {
    const s = emptyStore();
    if (!h || typeof h !== 'object') return s;
    if (h.days && typeof h.days === 'object') s.days = h.days;
    if (Array.isArray(h.activities)) s.activities = h.activities.filter((a) => a && a.id && Number.isFinite(a.ts));
    s.importedAt = Number(h.importedAt) || 0;
    return s;
  }

  global.Garmin = { parseFiles, merge, normalize, emptyStore, localKey, _collect: collect, _zipEntries: zipEntries };
})(window);
