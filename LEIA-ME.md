# Minha Saúde

App próprio de saúde, sem propaganda, que junta:

- a balança de bioimpedância Wellmix (protocolo do app **OKOK International**);
- os dados do relógio **Garmin** (passos, sono, FC, VFC, estresse, Body Battery e atividades);
- um **diário alimentar** com calorias, macros, vitaminas e minerais;
- as **medidas** com fita métrica (cintura, quadril, pescoço, peito, braço e coxa), com histórico;
- um **plano** com objetivo, meta de peso, metas diárias e projeção de quando você chega lá.

(Começou como "Minha Balança". O nome mudou, mas os identificadores internos não, para os dados continuarem.)

## Seus dados: onde ficam e como não perder

- Tudo fica **no celular**, no armazenamento do app. Nada vai para servidor nenhum, a não ser o que você ligar: a planilha do Google e a IA do diário (que recebe só a descrição da refeição).
- **Atualizar o app não apaga nada.** O APK novo instala por cima do antigo e mantém os dados, desde que seja assinado com a mesma chave (veja abaixo). O que apaga é **desinstalar** o app ou usar **Limpar dados** nas configurações do Android.
- **Backup automático (app Android):** alguns segundos depois de cada alteração, o app grava uma cópia completa em **Documentos/MinhaSaude/backup-AAAA-MM-DD.json** (guarda os últimos 14 dias). Essa pasta **não é apagada** se o app for desinstalado. Para recuperar: Perfil → **Restaurar backup** → escolha o arquivo mais recente.
- **Backup manual:** Perfil → **Fazer backup** abre o menu de compartilhar; salvar no Google Drive deixa uma cópia fora do celular.
- **Versão de navegador:** os dados ficam só naquele navegador e não se misturam com os do app Android (são armazenamentos separados). Para passar de um para o outro, faça backup em um e restaure no outro. O app avisa quando faz mais de 2 semanas sem backup.

**Por que dados já se perderam antes:** o Android só deixa um APK atualizar o app instalado se os dois tiverem a mesma assinatura digital. Um APK gerado em outro computador (ou em outra conta do Windows) sai com outra assinatura, o Android exige desinstalar o antigo, e desinstalar apaga os dados. Agora a assinatura é fixa: `scripts/build-apk.ps1` usa a chave `%USERPROFILE%\.minha-saudessinatura.keystore` (cópia da chave que assinou o APK instalado). **Guarde uma cópia desse arquivo no Google Drive.** Para gerar o APK em outro computador, copie-o para a mesma pasta lá antes de rodar `npm run apk`.

Para quem mexer no código: a chave do armazenamento (`balanca:v1` em `js/app.js`) e o `applicationId` do Android (`com.minhabalanca.app`) **não podem mudar**, senão o app passa a procurar os dados em outro lugar. Mudanças de formato são feitas em `normalizeDb()`, que converte dados e backups antigos.

## Diário, plano e nível do físico

- **Diário:** escreva do jeito que fala, como `1 ovo, 100 g de arroz, 100 g de patinho, 2 colheres de feijão`, e o app entende quantidades, medidas caseiras (unidade, colher, concha, fatia, copo…) e o alimento. Os valores vêm da **TACO** (Tabela Brasileira de Composição de Alimentos, 4ª ed., NEPA/Unicamp), com 593 alimentos que funcionam sem internet. Produtos de marca podem ser buscados na **Open Food Facts** (precisa de internet; o produto fica salvo depois) ou cadastrados à mão pela tabela da embalagem. Cada refeição pode virar um **cardápio** do plano, para repetir com um toque.
- **Câmera (app Android):** em Diário → Adicionar há dois botões:
  - **📷 Código de barras:** acha o produto nos seus alimentos salvos ou na Open Food Facts.
  - **📷 Foto da tabela:** recorta a tabela nutricional, lê o texto e preenche o formulário (porção, calorias, carboidratos, proteínas, gorduras totais e saturadas, fibras e sódio).

  A leitura entende o modelo novo da Anvisa (colunas "100 g | porção | %VD") e o antigo ("Quantidade por porção"), e avisa quando as calorias não batem com os macros. Você sempre confere antes de salvar. Se o código de barras não estiver na Open Food Facts, o app pede a foto da tabela e guarda o código: da próxima vez, ler o código já traz o alimento.

  Tudo roda no celular com o ML Kit do Google Play Services. Não precisa de permissão de câmera, e a foto não sai do aparelho. Na primeira vez, o Play Services pode levar um minuto para baixar o leitor. O código nativo está em `android/app/src/main/java/com/minhabalanca/app/ScannerPlugin.kt` e a leitura da tabela em `js/label.js`.
- **Falar o que comi (IA):** em Diário → Adicionar → **🎤 Falar o que comi**, diga algo como "comi um x-salada artesanal de 200 gramas, com bastante maionese". O que você falou aparece escrito: leia, corrija ou toque em **Falar mais** para acrescentar, e só então toque em **Calcular** (a consulta nunca começa sozinha). O **Gemini**, a IA do Google, separa o prato em partes e estima gramas, calorias, proteína, carboidrato, gordura, fibras, gordura saturada e sódio. Você confere, muda as gramas se precisar (0 tira o item) e toca em **OK**. O prato fica salvo com a etiqueta "IA" e depois aparece na busca, sem precisar de internet.
  - **Chave (uma vez só):** crie uma grátis em [aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) e cole em Perfil → **IA para calcular refeições**. O plano grátis tem limite de uso, que o Google mostra no AI Studio, e não inclui pesquisa na internet.
  - **Privacidade:** o Google recebe só a descrição da refeição. No plano grátis, pode usar esse texto para melhorar os produtos dele. A chave fica numa entrada separada do armazenamento (`minhasaude:geminiKey`), fora do arquivo de backup do app e da planilha (o backup da conta Google feito pelo próprio Android pode incluí-la, como todo o armazenamento do app). Ao trocar de celular, cole a chave de novo. **Nunca coloque uma chave no código:** o repositório é público.
  - **Voz:** no Android, abre a tela de voz do Google (o app não pede permissão de microfone). No navegador, usa o reconhecimento de voz dele, quando existe; senão, use o microfone do teclado.
  - É uma **estimativa**: em prato caseiro, o que mais erra é a quantidade de molho, óleo e queijo. Código em `js/ai.js` (consulta), `js/ai-ui.js` (tela) e `VoicePlugin.kt` (microfone).
- **Plano:** objetivo (perder gordura, manter, ganhar massa), meta de peso (com sugestões pela sua massa magra), ritmo e proteína por kg. O gasto diário vem, nesta ordem: do **diário + balança** (o mais fiel, depois de 2 semanas de registros), da **média do Garmin** ou de uma **estimativa** pelo metabolismo basal. O déficit é limitado a 25% do gasto e nunca fica abaixo do metabolismo basal.
- **Nível do físico:** a pontuação de 0 a 100 agora é contínua, e 100 é físico de atleta (estar só dentro das faixas saudáveis dá de 65 a 75). São 6 níveis (Precisa de atenção, Regular, Saudável, Em forma, Atlético, Elite) e o app mostra quantos kg de gordura a menos ou de músculo a mais faltam para o próximo, além do seu recorde.
- **Medidas:** cada medição fica no histórico (antes a cintura era um campo só, sobrescrito). A pontuação de cada pesagem usa a cintura medida mais perto daquela data. Com cintura e pescoço (e quadril, para mulheres), o app calcula a gordura pela fita (método da Marinha dos EUA), uma segunda opinião sobre a balança.

## Como funciona

- A balança não aceita conexão: ela só **anuncia** o peso e a impedância pelo Bluetooth. O app escuta esses anúncios e decodifica os bytes (formato documentado pelo projeto open source openScale, com as variantes V20, V11, VF0 e C0).
- A balança mede **peso** e **impedância**. O app calcula: IMC, gordura (% e kg), gordura visceral, músculo esquelético, massa muscular, massa magra, água, proteína, massa óssea, metabolismo basal, idade metabólica, relação cintura/altura (se a cintura for informada), peso ideal, tipo corporal, uma pontuação de 0 a 100 e uma análise em texto com a tendência dos últimos ~30 dias.
- As equações são publicadas (Sun 2003, Janssen 2000, Gallagher 2000, Katch-McArdle, Ashwell 2012). Gordura visceral, osso, proteína e idade metabólica são aproximações. São **estimativas** e podem diferir do app original. Use a "Correção da gordura" no Perfil para alinhar, se quiser.
- Gordura por segmento (braços, tronco, pernas) não é calculada: com eletrodos só nos pés, ela não pode ser medida.
- O backup inclui tudo: pesagens, Garmin, diário, medidas e plano.

## Dados do relógio Garmin (aba Saúde)

Há dois caminhos: o **app Android**, que puxa os dados sozinho pelo Health Connect, e a **importação por arquivo**, que funciona também na versão web e traz as métricas exclusivas do Garmin.

### App Android (recomendado)

O mesmo app, empacotado como app de Android com o [Capacitor](https://capacitorjs.com). Em relação à versão web:

- **Dados do Garmin automáticos:** lê do **Health Connect** o que o Garmin Connect grava no celular (passos, distância, calorias, andares, frequência cardíaca, FC de repouso, sono com fases, treinos, SpO₂, respiração). Sincroniza sozinho ao abrir o app.
- **Bluetooth nativo:** lê a balança sem precisar mexer em `chrome://flags`.
- **Backup e planilha** abrem o menu de compartilhar do Android (salvar no Drive, nos Arquivos, mandar por e-mail).

**Instalar no celular**

1. No **Garmin Connect**: Configurações → Apps conectados → **Health Connect** → ative e libere todos os dados.
2. Copie `dist/MinhaSaude.apk` para o celular (Google Drive, cabo USB ou mandando para você mesmo) e abra. O Android pede para permitir instalar apps dessa origem; permita. Se o Play Protect avisar que o app é desconhecido, toque em "Instalar mesmo assim" (é o seu app, sem passar pela Play Store).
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

O APK sai em `dist/MinhaSaude.apk`. O código web continua na raiz (é o que o GitHub Pages publica); `npm run sync` copia tudo para `www/` e para o projeto `android/`. O código nativo do Health Connect fica em `android/app/src/main/java/com/minhabalanca/app/HealthConnectPlugin.kt`.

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
| `js/foods-taco.js` | Tabela TACO (gerada por `tools/taco_to_js.py`) |
| `js/foods.js` | Busca de alimentos, porções caseiras, nutrientes e recomendações diárias, Open Food Facts |
| `js/label.js` | Lê a tabela nutricional fotografada (texto do ML Kit → valores por porção e por 100 g) |
| `js/sheets.js` | Envio para a planilha do Google e restauração a partir dela |
| `planilha.txt` | Código do Apps Script que vai dentro da planilha |
| `js/plan.js` | Tendência do peso, gasto calórico, metas, projeção e gordura pela fita |
| `js/today.js` | Telas Hoje, Diário, Medidas e Plano |
| `js/ai.js` | Consulta ao Gemini: descrição da refeição → partes, gramas e nutrientes |
| `js/ai-ui.js` | Tela "Falar o que comi" (microfone, conferência e OK) e o quadro da chave no Perfil |
| `js/app.js` | Lógica: pesagem, saúde, histórico, perfil, armazenamento e backup |
| `tools/taco_to_js.py` | Converte os CSVs da TACO ([raulfdm/taco-api](https://github.com/raulfdm/taco-api), MIT) em `js/foods-taco.js` |
| `sw.js` + `manifest.webmanifest` | Instalar na tela inicial e abrir sem internet |

## Para usar no celular pelo navegador (sem instalar o APK)

1. O app precisa estar publicado num endereço **https://** (GitHub Pages, Vercel, Netlify etc.).
2. Abra o endereço no **Chrome do Android**.
3. Uma vez só: em `chrome://flags`, ative **Experimental Web Platform features** e **Web Bluetooth new permissions backend**, e reinicie o Chrome.
4. Preencha o Perfil, toque em **Pesar** e suba na balança descalço.
5. No menu do Chrome, use **Adicionar à tela inicial** para ter o ícone como um app.

Se a balança não for reconhecida: Perfil → Diagnóstico Bluetooth → marque "Registrar sinais", suba na balança e tire um print da lista.

## No iPhone

O Safari e o Chrome do iPhone não deixam sites usarem Bluetooth. Para ler a balança (com bioimpedância), use o navegador **Bluefy – Web BLE Browser** (App Store):

1. Nos ajustes do Bluefy, ligue **Enable BLE Advertisements**, feche o Bluefy por completo e abra de novo.
2. No Bluefy, abra https://gabrielperin-gif.github.io/minha-balanca/ e salve nos favoritos.
3. Toque em **Pesar** e suba na balança; permita o Bluetooth quando ele pedir.

Use sempre pelo Bluefy: cada navegador guarda os dados separados. Para ter cópia e poder trocar de celular, conecte a planilha do Google (abaixo).

No Safari (ou no Chrome, pelo botão Compartilhar) dá para **Adicionar à Tela de Início**, mas nesse modo a balança não conecta: a pesagem é digitada.

O que muda em relação ao Android:

| | Android (APK) | iPhone (site) |
|---|---|---|
| Balança por Bluetooth | Sim | Só pelo navegador **Bluefy**. No Safari, a pesagem é digitada (o % de gordura pode ser copiado do app da balança). |
| Garmin automático (Health Connect) | Sim | Não. Dá para importar a exportação do Garmin (.zip) ou o arquivo do script. |
| Falar o que comi (IA) | Sim | Sim, com a própria chave. Se o navegador não tiver reconhecimento de voz, use o microfone do teclado. |
| Câmera (código de barras e foto da tabela) | Sim | Não. Busque o alimento pelo nome, pelo número do código de barras ou cadastre à mão. |
| Diário, plano, medidas, nível do físico, gráficos | Sim | Sim |
| Backup automático em arquivo | Sim (Documentos/MinhaSaude) | Não. Use a planilha do Google. |
| Planilha do Google | Sim | Sim |

## Planilha do Google

Em **Perfil → Planilha do Google**, o app passa a mandar tudo para uma planilha da própria pessoa, uns 20 segundos depois de cada alteração (e ao abrir o app, se algo ficou pendente). As abas são:

- Pesagens
- Medidas
- Diário
- Resumo por dia (comida, água, peso e relógio)
- Atividades
- Plano
- Sobre

Há também uma aba escondida com o backup completo. Com ela, conectar o app de outro celular à mesma planilha traz todos os dados de volta.

O "servidor" é um Apps Script colado na própria planilha (`planilha.txt`, passo a passo no começo do arquivo e na tela do app). Nada passa por servidores de terceiros. Um código de acesso secreto, gerado pelo app e registrado na planilha na primeira conexão, impede que outra pessoa grave ou leia os dados só com o endereço. Cada pessoa usa a sua planilha.

As abas são regravadas a cada envio: para análises próprias, use outras abas ou outra planilha.

## Testar no computador

```
python -m http.server 8765
```

Abra http://localhost:8765 e use Perfil → Diagnóstico → **Simular pesagem**.
