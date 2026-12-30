# Lume Launcher — launcher global de jogos para Windows

Launcher do Erik (v0.3.2, com **atualização automática** própria): visual estilo PS5 — home de Recentes com fileira de ícones que expandem e banner do jogo em tela cheia nítido, Biblioteca em grade de capas —, Steam + Epic + jogos de fora das lojas, afazeres por jogo, registro de sessões/tempo, overlay de FPS no **F9** e resumo de FPS da última sessão com dicas de desempenho.

Tudo fica **só no seu PC**: sem conta, sem telemetria, sem notificações. Os dados (favoritos, afazeres, sessões, configurações) são salvos em JSON na pasta de dados do app (`%APPDATA%\lume-game-launcher\lume-launcher-data.json`).

## Como instalar (Windows 11)

1. Baixe o **`Lume-Launcher-Windows-x64.zip`**, extraia a pasta inteira para onde quiser (ex.: Documentos ou Área de Trabalho) e abra o **`Lume Launcher.exe`** dentro dela. Não precisa instalar nada.
2. **Aviso do SmartScreen:** como o executável não tem assinatura digital de empresa, o Windows pode mostrar “O Windows protegeu seu PC” na primeira abertura. Clique em **Mais informações → Executar assim mesmo**. Isso é esperado para apps pessoais sem certificado pago.
3. Mantenha a pasta do launcher num lugar onde seu usuário pode gravar arquivos (não coloque em `C:\Program Files`), porque a atualização automática troca um arquivo dentro dela.

## Atualização automática

O atualizador é próprio e leve — **não depende de instalador nem de GitHub Releases**:

- Ao abrir, o launcher lê um manifesto pequeno (`update.json`) no repositório público do projeto. Se houver versão nova, ele baixa só o pacote do app (`app.asar`, poucos KB, publicado como texto em `updates/app.asar.b64`) — nada de baixar o ZIP inteiro de novo.
- Antes de oferecer qualquer coisa, ele **confere o SHA-256** do pacote baixado com o do manifesto. Se não conferir, o pacote é descartado e nada é aplicado.
- Com o pacote conferido, aparece um aviso no topo com o botão **Atualizar e reiniciar**. Ao clicar, o launcher fecha, um processo auxiliar troca o `resources\app.asar` (guardando backup `app.asar.bak`, restaurado se algo falhar) e reabre já na versão nova.
- Seus dados (favoritos, afazeres, sessões, configurações) ficam fora da pasta do programa e **não são apagados** nas atualizações.
- Em ⚙ Configurações dá para ver a **versão atual** e tocar em **Verificar atualizações** a qualquer momento.
- Sem internet ou com erro de rede, nada trava: o launcher abre normalmente, mostra um aviso discreto nas configurações e tenta de novo na próxima abertura.
- O download usa a rede do Chromium (a mesma que carrega as capas), com três espelhos do repositório (GitHub raw, jsDelivr e API do GitHub) — se um endereço estiver barrado no firewall/antivírus, o próximo é tentado. Se tudo falhar, o aviso nas configurações mostra um **código curto do erro** (ex.: `HTTP 404`, `ETIMEDOUT`) para facilitar o diagnóstico.
- A atualização leve só troca o código do app. Se uma versão futura mudar o runtime (Electron) ou arquivos auxiliares, o manifesto pode exigir baixar o pacote completo de novo — o launcher avisa nesse caso.

## Como funciona

### Detecção de jogos
- **Steam:** lê o caminho no registro (`HKCU\Software\Valve\Steam`), o `steamapps\libraryfolders.vdf` (todas as bibliotecas/discos) e cada `appmanifest_*.acf`. Capas e arte de fundo vêm da CDN pública da Steam pelo appid (`library_600x900`, `header`, `library_hero`) — precisa de internet na primeira exibição; depois o cache do app ajuda.
- **Epic:** lê os manifests `.item` nas pastas derivadas do ambiente (`%ProgramData%`) e do registro do Epic Games Launcher, incluindo subpastas e jogos em outros drives; manifesto sem `DisplayName` usa o `AppName`, e jogo instalado com a flag de incompleto ligada não é mais descartado. A Epic não expõe capa local de forma padronizada, então esses jogos mostram um placeholder bonito com o nome (melhoria futura: buscar arte online).
- **Fora das lojas:** botão **+ Jogo** → escolha o `.exe`. Dá para remover depois sem apagar o jogo.
- Abrir: Steam usa `steam://rungameid/<appid>`, Epic usa a URI do Epic Games Launcher, manual abre o executável direto. O launcher minimiza ao abrir o jogo.

### Navegação
Abas **Recentes** (só os últimos jogados, home estilo PS5 com painel de afazeres/FPS/conquistas), **Biblioteca** (grade com todos os jogos, sem painel lateral) e **Favoritos**. Filtros por loja (Steam/Epic/Fora das lojas) aparecem automaticamente só se houver jogo daquela biblioteca. Mouse (passar o mouse foca e expande sem cortar, clique seleciona, clique duplo joga), setas, **Enter** joga, **F** favorita, roda do mouse rola a fileira. Sem sessões ainda, Recentes mostra a biblioteca com um aviso discreto.

### Afazeres por jogo
No painel do jogo, anote o que quer fazer na sessão (“terminar a missão X”). Fica salvo localmente por jogo e continua lá na próxima vez.

### Sessões e tempo de jogo
Ao abrir um jogo pelo launcher, ele procura o processo do jogo (pela pasta de instalação) e registra início/fim e duração. Para jogos manuais, acompanha o processo aberto diretamente. Se o processo não for localizado em até 3 minutos, a sessão é marcada como não monitorada — sem inventar tempo.

### Overlay de FPS (F9) e resumo da sessão
- **F9** (global, funciona com o jogo aberto) mostra/esconde um overlay transparente no canto superior esquerdo com FPS, ms por quadro e tempo de sessão. Ele não captura cliques.
- A medição é real, feita pelo **PresentMon 2.6.1 da Intel** (incluído no pacote, licença MIT em `resources\presentmon\LICENSE.txt`), que lê eventos ETW do Windows **sem injetar nada no jogo** — mais seguro para anti-cheat.
- Ao fechar o jogo, o painel mostra FPS médio, **1% low**, ms médio por quadro, travadinhas e dicas (ex.: GPU saturada → baixar sombras/resolução ou usar DLSS/FSR; limite de CPU → fechar apps em segundo plano; estável → “já está bom”).
- **Se a medição falhar, o app diz “medição indisponível” e o motivo** — nunca mostra FPS inventado.

Recomendações para o overlay aparecer e medir bem:
- Use o jogo em **tela cheia sem bordas** (borderless). Em tela cheia exclusiva, alguns jogos escondem overlays externos.
- Se o PresentMon não capturar (permissão de ETW), feche o launcher e abra com **botão direito → Executar como administrador**.
- Jogue pelo menos alguns minutos: amostras com menos de 30 quadros não viram resumo.

### Conquistas
- **Steam:** opcional. Em ⚙ Configurações, informe seu **SteamID64** e uma **chave gratuita da Steam Web API** (steamcommunity.com/dev/apikey), com o perfil de jogos público. A chave fica só no seu PC. **Nunca informe sua senha** — o app não pede e não precisa.
- **Epic/fora das lojas:** a Epic não expõe suas conquistas por API pública, então nesta versão não há conquistas automáticas da Epic. Use os afazeres para acompanhar objetivos.

## Stack escolhida e por quê

**Electron 35 + @electron/packager** (pasta portátil Windows x64) + **atualizador próprio** (manifesto `update.json` + `app.asar` em base64 no repositório, com conferência de SHA-256). A configuração do electron-builder e o workflow do GitHub Actions continuam no projeto como alternativa, mas a atualização não depende mais deles — as execuções do Actions ficaram presas na fila na conta nova, então o caminho leve e direto venceu.

- Neste ambiente havia Node.js, mas **não** havia .NET SDK nem Rust/cargo instalados. WPF com `EnableWindowsTargeting` e Tauri com `cargo-xwin` exigiriam instalar toolchains pesados e ainda assim têm atritos de cross-compile (WPF/WinUI e WebView2 no Tauri).
- Electron empacota o executável Windows de forma confiável a partir do Linux, e a interface PS5 (animações, hero nítido, cards) é natural em HTML/CSS.
- O preço é o tamanho: a pasta tem ~286 MB (runtime do Chromium). Para um launcher pessoal, é aceitável nesta v1; migrar para Tauri depois é um caminho de otimização.
- O executável não é assinado (sem certificado pago), por isso o SmartScreen avisa. O pacote é gerado a partir do Linux com o @electron/packager; como a integração daqui só envia arquivos de texto ao repositório, a atualização viaja como `app.asar` em base64 (texto), e o ZIP completo é entregue direto ao Erik quando necessário.

## Limitações conhecidas (v0.3.2)

- Não foi testado em um Windows real pelo desenvolvedor (ambiente de build é Linux): detecção, F9 global, PresentMon e abertura via URIs precisam da sua validação no PC. Relate o que acontecer que ajustamos.
- Capas da Epic/fora das lojas são placeholders (sem arte automática ainda).
- Tempo de jogo conta apenas sessões abertas pelo launcher (não importa o histórico da Steam/Epic).
- Conquistas automáticas só da Steam e só com chave + perfil público.
- O overlay pode não aparecer em tela cheia exclusiva; use borderless.
- A medição de FPS pode exigir executar como administrador, dependendo das permissões ETW do PC.
- Sem assinatura digital: SmartScreen avisa na primeira abertura.

## Próximos passos sugeridos

1. Validar no seu PC: detecção Steam/Epic, abertura dos jogos, F9 e uma sessão completa com resumo de FPS.
2. Capas automáticas para Epic/manual (SteamGridDB) e capa personalizada por jogo.
3. Importar tempo de jogo e conquistas da Steam em lote; “próxima conquista” sugerida.
4. Métricas extras no overlay (CPU/GPU/temperatura) e comparativo entre sessões.
5. Se fizer sentido, migração para Tauri para reduzir tamanho/consumo.

## Desenvolvimento

```powershell
npm install
npm test          # testes dos parsers (Steam VDF/ACF, Epic manifest, PresentMon CSV)
npm run dist:win  # instalador NSIS em release\ (sem publicar)
```

`npm run dist:win` antes gera o ícone (`scripts/prepare-icon.js`, a partir de `build/icon.ico.b64`) e garante o PresentMon (`scripts/prepare-presentmon.js`, baixa o binário oficial 2.6.1 da Intel e confere o SHA-256 `809c339627136cb618b1c702a330045614d90bed42a9a4c74f0d817d8142845a`). O script antigo `npm run package:win` (pasta portátil em `dist\`) continua disponível.

### Publicar uma versão nova (fluxo de atualização)

1. Suba a versão no `package.json` (ex.: `0.3.0` → `0.4.0`) — e no `package-lock.json`, via `npm install --package-lock-only`.
2. Rode os testes (`npm test`) e reempacote a pasta portátil (`npm run package:win`).
3. Gere `updates/app.asar.b64` a partir do `resources/app.asar` do pacote (base64 quebrado em linhas) e atualize o `update.json` na raiz: `version` nova, `notes` curtas em pt-BR, `asarUrl` apontando para o `updates/app.asar.b64` no repositório e `sha256` do `app.asar` binário. Confira que o base64 decodifica para um arquivo com o mesmo SHA-256.
4. Envie ao repositório os arquivos alterados, incluindo `update.json` e `updates/app.asar.b64`. Quem já tem o launcher recebe a atualização na próxima abertura (ou pelo botão **Verificar atualizações**).

A atualização automática só funciona na versão **empacotada** (não em `npm start`). Se a versão nova exigir runtime/arquivos novos além do código do app, use o campo `minVersion` do manifesto para forçar o download do pacote completo em versões antigas demais.
