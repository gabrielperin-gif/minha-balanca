/*
 * Recursos do app Android (Capacitor). No navegador, Native.isApp é false e
 * nada aqui é usado: o app web continua funcionando como antes.
 *
 *  - Bluetooth nativo para ler os anúncios da balança (sem chrome://flags)
 *  - Health Connect: dados do Garmin Connect gravados no Android
 *  - Salvar/compartilhar arquivos (backup e planilha), já que o WebView não baixa arquivos
 */
(function (global) {
  'use strict';

  const Cap = global.Capacitor;
  const isApp = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  const cache = {};
  function plugin(name) {
    if (!isApp) return null;
    if (!cache[name]) cache[name] = (Cap.Plugins && Cap.Plugins[name]) || (Cap.registerPlugin && Cap.registerPlugin(name));
    return cache[name];
  }

  // "a1 b2 c3" ou "a1b2c3" → DataView
  function hexToDataView(hex) {
    const clean = String(hex || '').replace(/[^0-9a-f]/gi, '');
    const bytes = new Uint8Array(clean.length >> 1);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
    return new DataView(bytes.buffer);
  }

  /* ---------------- Bluetooth ---------------- */
  let scanListener = null;
  const ble = {
    /**
     * Começa a escutar anúncios. onAdv recebe o mesmo formato do Web Bluetooth:
     * { device:{id,name}, rssi, manufacturerData: Map<número, DataView> }
     */
    async start(onAdv) {
      const B = plugin('BluetoothLe');
      // Sem "neverForLocation": com essa opção o Android esconde anúncios tipo beacon, como os da balança.
      await B.initialize({ androidNeverForLocation: false });
      const on = await B.isEnabled().catch(() => ({ value: true }));
      if (on && on.value === false) throw new Error('O Bluetooth do celular está desligado.');
      if (typeof B.isLocationEnabled === 'function') {
        const loc = await B.isLocationEnabled().catch(() => ({ value: true }));
        if (loc && loc.value === false) throw new Error('Ligue a Localização do celular: o Android exige isso para procurar aparelhos Bluetooth.');
      }
      await ble.stop();
      scanListener = await B.addListener('onScanResult', (r) => {
        const md = new Map();
        for (const [k, v] of Object.entries(r.manufacturerData || {})) md.set(Number(k), hexToDataView(v));
        onAdv({
          device: { id: r.device && r.device.deviceId, name: r.localName || (r.device && r.device.name) || '' },
          name: r.localName,
          rssi: r.rssi,
          manufacturerData: md,
        });
      });
      await B.requestLEScan({ allowDuplicates: true, scanMode: 2 /* baixa latência */ });
    },
    async stop() {
      const B = plugin('BluetoothLe');
      if (!B) return;
      try { await B.stopLEScan(); } catch (e) { /* já parado */ }
      if (scanListener) { try { await scanListener.remove(); } catch (e) {} scanListener = null; }
    },
  };

  /* ---------------- Health Connect ---------------- */
  const hc = {
    async availability() { return (await plugin('HealthConnect').availability()).status; },
    granted() { return plugin('HealthConnect').getGranted(); },
    authorize() { return plugin('HealthConnect').authorize(); },
    openSettings() { return plugin('HealthConnect').openSettings(); },
    read(start, end) { return plugin('HealthConnect').readDays({ start, end }); },
  };

  /* ---------------- Arquivos ---------------- */
  async function saveFile(name, text) {
    const FS = plugin('Filesystem'), Share = plugin('Share');
    const r = await FS.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    await Share.share({ title: name, dialogTitle: 'Salvar ou enviar ' + name, files: [r.uri] });
  }

  /*
   * Backup automático em Documentos/MinhaSaude no armazenamento do celular.
   * Essa pasta não é apagada quando o app é desinstalado: se algum dia os
   * dados sumirem, é só usar Perfil → Restaurar backup e escolher o arquivo.
   * Um arquivo por dia (o do dia é regravado); guarda os últimos 14.
   */
  const BK_DIR = 'MinhaSaude';
  async function autoBackup(text, dateKey) {
    const FS = plugin('Filesystem');
    try {
      const p = await FS.checkPermissions();
      if (p && p.publicStorage && p.publicStorage !== 'granted') await FS.requestPermissions();
    } catch (e) { /* Android 11+: não precisa */ }
    let path = `${BK_DIR}/backup-${dateKey}.json`;
    try {
      await FS.writeFile({ path, data: text, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
    } catch (e) {
      // Arquivo do dia criado por uma instalação anterior do app (o Android não deixa regravar): usa outro nome.
      path = `${BK_DIR}/backup-${dateKey}-${Date.now().toString(36)}.json`;
      await FS.writeFile({ path, data: text, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
    }
    try {
      const r = await FS.readdir({ path: BK_DIR, directory: 'DOCUMENTS' });
      const names = (r.files || []).map((f) => (typeof f === 'string' ? f : f.name)).filter((n) => /^backup-\d{4}-\d{2}-\d{2}.*\.json$/.test(n)).sort();
      for (const n of names.slice(0, Math.max(0, names.length - 14))) {
        await FS.deleteFile({ path: `${BK_DIR}/${n}`, directory: 'DOCUMENTS' }).catch(() => {});
      }
    } catch (e) { /* limpeza é opcional */ }
    return 'Documentos/' + path;
  }

  // Câmera do diário (js/label.js interpreta o texto da tabela nutricional).
  const scan = {
    barcode: () => plugin('Scanner').barcode().then((r) => r.code),
    label: () => plugin('Scanner').label(),
  };
  // Microfone: abre a tela de voz do Google e devolve o texto falado.
  const voice = { listen: (prompt) => plugin('Voice').listen({ prompt }).then((r) => r.text) };
  const isCancel = (e) => /cancel/i.test(String((e && (e.code || e.message)) || e));

  global.Native = { isApp, ble, hc, saveFile, autoBackup, scan, voice, isCancel, _hexToDataView: hexToDataView };
})(window);
