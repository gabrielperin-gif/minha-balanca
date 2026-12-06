# Minha Balança

App próprio, sem propaganda, para a balança de bioimpedância Wellmix (protocolo do app **OKOK International**), com os dados de saúde do relógio **Garmin** (passos, sono, FC, VFC, estresse, Body Battery e atividades).

## Como funciona

- A balança não aceita conexão: ela só **anuncia** o peso e a impedância pelo Bluetooth. O app escuta esses anúncios e decodifica os bytes (formato documentado pelo projeto open source openScale, com as variantes V20, V11, VF0 e C0).
- A balança mede **peso** e **impedância**. O app calcula: IMC, gordura (% e kg), gordura visceral, músculo esquelético, massa muscular, massa magra, água, proteína, massa óssea, metabolismo basal, idade metabólica, relação cintura/altura (se a cintura for informada), peso ideal, tipo corporal, uma pontuação de 0 a 100 e uma análise em texto com a tendência dos últimos ~30 dias.
- As equações são publicadas (Sun 2003, Janssen 2000, Gallagher 2000, Katch-McArdle, Ashwell 2012). Gordura visceral, osso, proteína e idade metabólica são aproximações. São **estimativas** e podem diferir do app original. Use a "Correção da gordura" no Perfil para alinhar, se quiser.
- Gordura por segmento (braços, tronco, pernas) não é calculada: com eletrodos só nos pés, ela não pode ser medida.
- Tudo fica salvo **só no celular**. Use "Fazer backup" de vez em quando (o backup inclui os dados do Garmin).

## Dados do relógio Garmin (aba Saúde)

Há dois caminhos: o **app Android**, que puxa os dados sozinho pelo Health Connect, e a **importação por arquivo**, que funciona também na versão web e traz as métricas exclusivas do Garmin.

### App Android (recomendado)

O mesmo app, empacotado como app de Android com o [Capacitor](https://capacitorjs.com). Em relação à versão web:

- **Dados do Garmin automáticos:** lê do **Health Connect** o que o Garmin Connect grava no celular (passos, distância, calorias, andares, frequência cardíaca, FC de repouso, sono com fases, treinos, SpO₂, respiração). Sincroniza sozinho ao abrir o app.
- **Bluetooth nativo:** lê a balança sem precisar mexer em `chrome://flags`.
- **Backup e planilha** abrem o menu de compartilhar do Android (salvar no Drive, nos Arquivos, mandar por e-mail).

**Instalar no celular**

1. No **Garmin Connect**: Configurações → Apps conectados → **Health Connect** → ative e libere todos os dados.
2. Copie `dist/MinhaBalanca.apk` para o celular (Google Drive, cabo USB ou mandando para você mesmo) e abra. O Android pede para permitir instalar apps dessa origem; permita. Se o Play Protect avisar que o app é desconhecido, toque em "Instalar mesmo assim" (é o seu app, sem passar pela Play Store).
3. Abra o app → **Saúde** → **Conectar ao Health Connect** e libere tudo.
4. Na primeira pesagem, permita **Dispositivos próximos** e **Localização** (o Android exige isso para achar a balança).

O Health Connect já vem no Android 14 ou mais novo. No Android 9 a 13, instale-o pela Play Store.

**O que o Health Connect não recebe do Garmin:** Body Battery, VFC do Garmin, estresse, nota do sono, minutos de intensidade e VO₂ máx. são métricas exclusivas do Garmin. Para tê-las, importe a exportação do Garmin (abaixo) de vez em quando. O app junta as duas fontes sem duplicar nada.

**Gerar o APK**

Requisitos (uma vez só): Node 24+, JDK 21 (`winget install Microsoft.OpenJDK.21`) e as ferramentas de linha de comando do Android SDK em `%LOCALAPPDATA%\Android\Sdk` (o Gradle baixa o resto).

```
npm install
npm run apk
```

O APK sai em `dist/MinhaBalanca.apk`. O código web continua na raiz (é o que o GitHub Pages publica); `npm run sync` copia tudo para `www/` e para o projeto `android/`. O código nativo do Health Connect fica em `android/app/src/main/java/com/minhabalanca/app/HealthConnectPlugin.kt`.

> Nota técnica: `scripts/build-apk.ps1` aponta o `jdk.net.unixdomain.tmpdir` do Java para `C:\Users\Public\jt`. No Windows, o Java falha com "Unable to establish loopback connection" quando a pasta TEMP tem nome curto (como `GABRIE~1`), o que acontece com nomes de usuário com espaço.

### Importação por arquivo

O Garmin não oferece API para apps pessoais (a Health API é só para empresas aprovadas), então, fora do Health Connect, os dados entram por arquivo. Há dois jeitos:

**1. Exportação oficial (recomendado para o histórico)**

1. Em [garmin.com → Conta → Gerenciamento de dados → Exportar dados](https://www.garmin.com/account/datamanagement/exportdata/), toque em **Solicitar exportação**.
2. O Garmin manda um e-mail com o link de um `.zip` (de minutos a algumas horas).
3. No app: **Saúde → Escolher arquivo do Garmin** e selecione o `.zip`. Ele é lido no próprio celular; nada sai do aparelho.

**2. Script de sincronização (para atualizar no dia a dia)**

O script `tools/garmin_sync.py` usa a biblioteca não oficial [python-garminconnect](https://github.com/cyberjunky/python-garminconnect) para baixar os últimos dias e gerar um `garmin-sync.json`, que se importa do mesmo jeito.

```
pip install --upgrade garminconnect curl_cffi
python tools/garmin_sync.py --days 30 --out "G:/Meu Drive/garmin-sync.json"
```

Na primeira vez ele pede e-mail, senha e o código MFA (se houver) e guarda um token em `~/.garminconnect`; depois não pede mais. Salvando o arquivo numa pasta do Google Drive, ele aparece no celular para importar. Precisa de Python 3.12+. Por ser não oficial, pode parar de funcionar se o Garmin mudar o login (aconteceu em março de 2026); a exportação oficial continua valendo.

Importar de novo nunca apaga nada: dias e atividades são juntados, e o dado mais novo vence.

**O que aparece:** resumo do dia (passos, sono com fases e nota, FC de repouso, VFC, Body Battery, estresse, calorias, minutos de intensidade, VO₂ máx., SpO₂), gráficos de 14 dias a 1 ano (incluindo o peso da balança para comparar), análise da semana contra o seu próprio normal (FC de repouso subindo, VFC caindo, sono curto, meta da OMS de 150 min) e o **balanço energético**: gasto do relógio + variação do peso na balança = estimativa de quanto você está comendo.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `index.html` | Telas do app |
| `css/styles.css` | Visual (claro e escuro) |
| `js/okok.js` | Decodificador do Bluetooth da balança |
| `js/body.js` | Cálculos de composição corporal, faixas, pontuação e análise |
| `js/metrics.js` | Cartões dos índices, barras de faixa e explicações |
| `js/garmin.js` | Leitura do ZIP de exportação do Garmin e do JSON do script |
| `js/health.js` | Aba Saúde: resumo do dia, gráficos, análise e atividades |
| `js/native.js` | Ponte com o app Android: Bluetooth nativo, Health Connect e arquivos |
| `android/` | Projeto Android (Capacitor), com o plugin do Health Connect |
| `scripts/` | `build-web.mjs` (copia o app para `www/`) e `build-apk.ps1` (gera o APK) |
| `tools/garmin_sync.py` | Script opcional que baixa os dados do Garmin Connect |
| `js/app.js` | Lógica: pesagem, saúde, histórico, perfil, backup |
| `sw.js` + `manifest.webmanifest` | Instalar na tela inicial e abrir sem internet |

## Para usar no celular pelo navegador (sem instalar o APK)

1. O app precisa estar publicado num endereço **https://** (GitHub Pages, Vercel, Netlify etc.).
2. Abra o endereço no **Chrome do Android**.
3. Uma vez só: em `chrome://flags`, ative **Experimental Web Platform features** e **Web Bluetooth new permissions backend**, e reinicie o Chrome.
4. Preencha o Perfil, toque em **Pesar** e suba na balança descalço.
5. No menu do Chrome, use **Adicionar à tela inicial** para ter o ícone como um app.

Se a balança não for reconhecida: Perfil → Diagnóstico Bluetooth → marque "Registrar sinais", suba na balança e tire um print da lista.

## Testar no computador

```
python -m http.server 8765
```

Abra http://localhost:8765 e use Perfil → Diagnóstico → **Simular pesagem**.
