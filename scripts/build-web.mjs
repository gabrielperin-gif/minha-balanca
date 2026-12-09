// Copia os arquivos do app web (que ficam na raiz por causa do GitHub Pages)
// para www/, a pasta que o Capacitor empacota no app Android.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const FILES = ['index.html', 'manifest.webmanifest', 'sw.js', 'planilha.txt', 'css', 'js', 'icons'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, `www/${f}`, { recursive: true });
console.log('www/ atualizado');
