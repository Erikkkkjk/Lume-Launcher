# Lume Launcher — launcher global de jogos para Windows

Launcher do Erik (v0.2.0, agora com **atualização automática**): visual estilo PS5, jogos lado a lado com animação ao passar o mouse/selecionar, fundo dinâmico com a arte do jogo, Steam + Epic + jogos manuais, afazeres por jogo, registro de sessões/tempo, overlay de FPS no **F9** e resumo de FPS da última sessão com dicas de desempenho.

Tudo fica **só no seu PC**: sem conta, sem telemetria, sem notificações. Os dados (favoritos, afazeres, sessões, configurações) são salvos em JSON na pasta de dados do app (`%APPDATA%\lume-game-launcher\lume-launcher-data.json`).

## Como instalar (Windows 11)

1. Na página de releases do repositório (github.com/Erikkkkjk/lume-launcher/releases), baixe o instalador **`Lume-Launcher-Setup-<versão>.exe`** da versão mais recente.
2. Abra o instalador e siga os passos (dá para escolher a pasta; ele cria atalho na área de trabalho e no menu Iniciar). Instala só para o seu usuário, sem pedir administrador.
3. **Aviso do SmartScreen:** como o instalador não tem assinatura digital de empresa, o Windows pode mostrar “O Windows protegeu seu PC”. Clique em **Mais informações → Executar assim mesmo**. Isso é esperado para apps pessoais sem certificado pago — e pode aparecer de novo na primeira atualização.
4. A versão portátil antiga (ZIP) continua funcionando, mas **não se atualiza sozinha**. Para receber atualizações automáticas, use o instalador.

## Atualização automática

- Ao abrir, o launcher verifica se há versão nova no **GitHub Releases** deste repositório e, se houver, **baixa em segundo plano** — só a parte que mudou, quando possível.
- Quando o download termina, aparece um aviso no topo: **“Atualização baixada”** com o botão **Atualizar e reiniciar**. Um clique e ele instala e reabre já na versão nova. Se você fechar o launcher sem clicar, a atualização é instalada ao sair.
- Seus dados (favoritos, afazeres, sessões, configurações) ficam fora da pasta do programa e **não são apagados** nas atualizações.
- Em ⚙ Configurações dá para ver a **versão atual** e tocar em **Verificar atualizações** a qualquer momento.
- Sem internet ou com erro de rede, nada trava: o launcher abre normalmente e tenta de novo na próxima abertura.

## Como funciona

### Detecção de jogos
- **Steam:** lê o caminho no registro (`HKCU\Software\Valve\Steam`), o `steamapps\libraryfolders.vdf` (todas as bibliotecas/discos) e cada `appmanifest_*.acf`. Capas e arte de fundo vêm da CDN pública da Steam pelo appid (`library_600x900`, `header`, `library_hero`) — precisa de internet na primeira exibição; depois o cache do app ajuda.
- **Epic:** lê os manifests `.item` em `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests`. A Epic não expõe capa local de forma padronizada, então esses jogos mostram um placeholder bonito com o nome (melhoria futura: buscar arte online).
- **Manual:** botão **+ Jogo manual** → escolha o `.exe`. Dá para remover depois sem apagar o jogo.
- Abrir: Steam usa `steam://rungameid/<appid>`, Epic usa a URI do Epic Games Launcher, manual abre o executável direto. O launcher minimiza ao abrir o jogo.

### Navegação
Mouse (passar o mouse foca e expande o card, clique seleciona, clique duplo joga), setas ←/→, **Enter** joga, **F** favorita. Busca e filtros: Todos, Recentes, Favoritos, Steam, Epic, Manuais.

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
- **Epic/manual:** a Epic não expõe suas conquistas por API pública, então nesta versão não há conquistas automáticas da Epic. Use os afazeres para acompanhar objetivos.

## Stack escolhida e por quê

**Electron 35 + electron-builder** (instalador NSIS x64) + **electron-updater** (atualização pelo GitHub Releases). A v0.1.0 foi uma pasta portátil via @electron/packager; esse script continua no projeto como alternativa.

- Neste ambiente havia Node.js, mas **não** havia .NET SDK nem Rust/cargo instalados. WPF com `EnableWindowsTargeting` e Tauri com `cargo-xwin` exigiriam instalar toolchains pesados e ainda assim têm atritos de cross-compile (WPF/WinUI e WebView2 no Tauri).
- Electron empacota o executável Windows de forma confiável a partir do Linux, e a interface PS5 (animações, blur, cards) é natural em HTML/CSS.
- O preço é o tamanho: a pasta tem ~286 MB (runtime do Chromium). Para um launcher pessoal, é aceitável nesta v1; migrar para Tauri depois é um caminho de otimização.
- O instalador NSIS não é assinado (sem certificado pago), por isso o SmartScreen avisa. O build oficial roda no GitHub Actions (Windows), porque a integração daqui só envia arquivos de texto ao repositório — binários (instalador, ícone .ico, PresentMon.exe) são gerados/baixados no próprio workflow.

## Limitações conhecidas (v0.2.0)

- Não foi testado em um Windows real pelo desenvolvedor (ambiente de build é Linux): detecção, F9 global, PresentMon e abertura via URIs precisam da sua validação no PC. Relate o que acontecer que ajustamos.
- Capas da Epic/manuais são placeholders (sem arte automática ainda).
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

### Publicar uma versão nova (fluxo de release)

1. Suba a versão no `package.json` (ex.: `0.2.0` → `0.3.0`) — e no `package-lock.json`, via `npm install --package-lock-only`.
2. Envie o código para a branch `main` do repositório `Erikkkkjk/lume-launcher`.
3. O GitHub Actions (`.github/workflows/release.yml`) roda no Windows: instala dependências, roda os testes, gera ícone/PresentMon e publica com `electron-builder --publish always` a release `v<versão>` com instalador, `latest.yml` e blockmap.
4. Quem já tem o launcher instalado recebe a atualização automaticamente na próxima abertura.

Push na `main` **sem** subir a versão não republica nada: o workflow confere se a release daquela versão já existe e pula a publicação. A atualização automática só funciona na versão **instalada** (não em `npm start` nem no ZIP portátil).
