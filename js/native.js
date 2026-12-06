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

  global.Native = { isApp, ble, hc, saveFile, _hexToDataView: hexToDataView };
})(window);
