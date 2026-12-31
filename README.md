# Lume Launcher — launcher global de jogos para Windows

Launcher do Erik (v0.4.8, **aplicativo instalável** no Windows, com **atualização automática** própria): visual estilo PS5 — home de Recentes com fileira de ícones que expandem e banner do jogo em tela cheia nítido, Biblioteca em grade de capas —, Steam + Epic + jogos de fora das lojas, página de cada jogo, registro de sessões/tempo, overlay de FPS no **F9** e resumo da última sessão (FPS, tempo e conquistas da sessão) e interface adaptada a qualquer resolução, sem emojis.

Tudo fica **só no seu PC**: sem telemetria e sem notificações. As contas Steam/Epic são opcionais (login sempre na página oficial de cada loja — o app **nunca pede sua senha**); tokens e dados (favoritos, sessões, configurações) ficam só na pasta de dados do app (`%APPDATA%\Lume Launcher\`), com o token da Epic criptografado pelo Windows (safeStorage) quando disponível. Nada disso vai para o repositório nem para o pacote.

## Como instalar (Windows 11)

Desde a v0.4.3 o Lume Launcher é um **aplicativo instalado**, como a Steam ou a Epic:

1. Baixe o **`Lume-Launcher-Setup.exe`** e abra. Ele instala **só para o seu usuário, sem pedir administrador**, em `%LocalAppData%\Programs\Lume Launcher` (dá para trocar a pasta no instalador, se quiser).
2. O instalador cria **atalho na Área de Trabalho e no Menu Iniciar**, o launcher aparece em **Configurações → Aplicativos → Aplicativos instalados** (com desinstalador) e **abre sozinho ao terminar** a instalação.
3. **Aviso do SmartScreen:** como o instalador não tem assinatura digital de empresa, o Windows pode mostrar “O Windows protegeu seu PC” na primeira abertura. Clique em **Mais informações → Executar assim mesmo**. Isso é esperado para apps pessoais sem certificado pago.
4. **Seus dados são preservados:** favoritos, sessões, configurações e contas conectadas ficam na pasta de dados (`%APPDATA%\Lume Launcher\`), fora da pasta do programa. Instalar por cima da versão portátil antiga, atualizar ou desinstalar **não apaga** esses dados (o desinstalador mantém a pasta de dados de propósito).
5. Para **desinstalar**: Configurações → Aplicativos → Aplicativos instalados → Lume Launcher → Desinstalar (ou pelo Menu Iniciar). Os atalhos somem junto; se um dia quiser apagar também os dados, apague a pasta `%APPDATA%\Lume Launcher\` manualmente.
6. Abrir o launcher de novo com ele já aberto só traz a janela existente para a frente (instância única, como Steam/Epic).

**Ícone novo (v0.4.8):** estrela lapidada estilo diamante em cor mística violeta/azul, como nas primeiras versões. O ícone do executável/atalhos **não muda pela atualização leve** — rode o instalador uma vez para trocar; o resto da v0.4.8 chega pela atualização automática.

**Alternativa portátil:** o `Lume-Launcher-Windows-x64.zip` continua existindo — extraia a pasta inteira para onde quiser e abra o `Lume Launcher.exe` dentro dela, sem instalar. Nesse caso, mantenha a pasta num lugar onde seu usuário pode gravar arquivos (não coloque em `C:\Program Files`), porque a atualização automática troca um arquivo dentro dela. O instalador é o caminho recomendado.

## Atualização automática

O atualizador é próprio e leve — **não depende de instalador nem de GitHub Releases**:

- Ao abrir, o launcher lê um manifesto pequeno (`update.json`) no repositório público do projeto. Se houver versão nova, ele baixa só o pacote do app (`app.asar` compactado com gzip e publicado como texto em `updates/app.asar.b64`, desde a v0.3.3) — nada de baixar o ZIP inteiro de novo. O pacote baixado fica guardado como `app-<versão>.bin` na pasta de dados (nunca `.asar`: o Electron intercepta arquivos com essa extensão e o download quebrava com "Invalid package" até a v0.4.1 corrigir). Quem ainda está na v0.3.2 ou anterior precisa instalar a versão nova uma vez pelo instalador (ou ZIP completo), porque o atualizador dessas versões está quebrado por esse bug; da v0.4.1 em diante as atualizações voltam a ser leves — e quem está na v0.4.1/v0.4.2, onde o relançamento pós-atualização podia falhar, recebe a correção do aplicador já na v0.4.3, mas o caminho garantido é instalar a v0.4.3 pelo `Lume-Launcher-Setup.exe`.
- Antes de oferecer qualquer coisa, ele **confere o SHA-256** do pacote baixado com o do manifesto. Se não conferir, o pacote é descartado e nada é aplicado.
- Com o pacote conferido, aparece um aviso no topo com o botão **Atualizar e reiniciar**. Ao clicar, um aplicador desacoplado é iniciado e o launcher **só fecha depois que ele confirma que começou**; o aplicador espera o processo encerrar, troca o `resources\app.asar` (guardando backup `app.asar.bak`, restaurado se algo falhar) e **relança o launcher em todos os casos** — na versão nova se deu certo, na antiga se algo falhou. Até a v0.4.2 esse passo podia falhar em silêncio e o launcher não reabria (bug real); desde a v0.4.3 ele grava **log** (`updates\update-log.txt` na pasta de dados) e o **resultado** da tentativa, que aparece em Configurações na abertura seguinte. Se o aplicador nem iniciar, o launcher continua aberto e avisa, em vez de fechar para o nada.
- Seus dados (favoritos, sessões, configurações) ficam fora da pasta do programa e **não são apagados** nas atualizações.
- Em Configurações dá para ver a **versão atual** e tocar em **Verificar atualizações** a qualquer momento.
- Sem internet ou com erro de rede, nada trava: o launcher abre normalmente, mostra um aviso discreto nas configurações e tenta de novo na próxima abertura.
- O download usa a rede do Chromium (a mesma que carrega as capas), com três espelhos do repositório (GitHub raw, jsDelivr e API do GitHub) — se um endereço estiver barrado no firewall/antivírus, o próximo é tentado. Se tudo falhar, o aviso nas configurações mostra um **código curto do erro** (ex.: `HTTP 404`, `ETIMEDOUT`) para facilitar o diagnóstico.
- A atualização leve só troca o código do app. Se uma versão futura mudar o runtime (Electron) ou arquivos auxiliares, o manifesto pode exigir baixar o pacote completo de novo — o launcher avisa nesse caso.

## Como funciona

### Detecção de jogos
- **Steam:** lê o caminho no registro (`HKCU\Software\Valve\Steam`), o `steamapps\libraryfolders.vdf` (todas as bibliotecas/discos) e cada `appmanifest_*.acf`. Capas e arte de fundo vêm da CDN pública da Steam pelo appid (`library_600x900`, `header`, `library_hero`) — precisa de internet na primeira exibição; depois o cache do app ajuda.
- **Epic:** lê os manifests `.item` nas pastas derivadas do ambiente (`%ProgramData%`) e do registro do Epic Games Launcher, incluindo subpastas e jogos em outros drives; manifesto sem `DisplayName` usa o `AppName`, e jogo instalado com a flag de incompleto ligada não é mais descartado. A Epic não expõe capa local de forma padronizada, então a capa/ícone/banner são buscados na internet (catálogos Epic/GOG e busca de imagens, ver Varredura do PC).
- **Conta Steam (opcional):** em Configurações → Contas → **Conectar Steam** abre a página oficial de login da Steam — é só logar, **sem chave de API e sem nenhum campo técnico**. A sessão fica guardada só no seu PC (partição própria do app) e sincroniza a biblioteca da conta (possuídos, horas, capas, resumo de conquistas), incluindo jogos não instalados com botão **Instalar** (`steam://install/<appid>`). A sincronização é completa e automática: ao abrir e a cada 30 minutos com o launcher aberto, sem precisar apertar botão; cada sync substitui o conjunto da conta de uma vez (sem duplicar a cada sincronização, jogo removido da conta some) e nomes/tipos/capas de todos os jogos são completados em segundo plano com progresso até terminar. Se a sessão expirar, o app avisa e pede para conectar de novo, sem apagar a biblioteca já sincronizada. Desconectar limpa a sessão guardada.
- **Conta Epic (opcional):** **Conectar Epic** abre o login oficial da Epic e sincroniza a biblioteca da conta com capas (paginação completa dos entitlements, token renovado sem apagar a sessão, erro exato em pt-BR no card da conta quando algo falha, sem biblioteca vazia fingida); a sincronização também é automática ao abrir e a cada 30 minutos. Não instalados instalam pelo launcher da Epic. É uma integração **não oficial** (mesmo fluxo de launchers abertos como Heroic/Legendary): se a Epic mudar o sistema, pode quebrar até ajustarmos.
- **Varredura do PC:** além das lojas, o launcher procura jogos instalados nas pastas de primeiro nível dos discos C:–G: (exceto pastas do sistema como Windows/Program Files/ProgramData), descendo a árvore inteira (até 8 níveis, vários jogos na mesma pasta-mãe, executável em `bin`/`Binaries`/`Win64`/`x64`/`game`), com tetos de tempo/quantidade e progresso e exigindo sinais fortes de jogo (executável casando com a pasta, arquivos de dados do jogo, `steam_api`/Unity/Unreal etc.). Desde a v0.4.6 ele também lê a **configuração do próprio Hydra** no AppData para descobrir a pasta de downloads dele e varre essa pasta inteira, além dos caminhos padrão (`C:\Hydra`, `Downloads\Hydra` etc.); desde a v0.4.7 ele também lê os **registros de biblioteca do Hydra** (caminhos de instalação que o próprio Hydra conhece, somente leitura) e aceita **pastas de jogos escolhidas por você** (**+ Pasta de jogos** na Biblioteca ou em Configurações → Pastas de jogos): a pasta fica salva e é varrida em toda atualização — saída garantida se algum jogo do Hydra não for achado sozinho. Ferramenta de dev/áudio (ex.: `audio-studio-mcp`), servidor, bot, CLI e editor de código/áudio/vídeo **não** entram como jogo em nenhuma fonte, e executável solto sem sinais de jogo (sem dados/engine/`steam_api`) também não — sem ressuscitar os "jogos aleatórios": registro de desinstalação continua **não** sendo fonte. No topo da Biblioteca aparece, discreto, quantos jogos vieram de cada fonte (Steam/Epic/conta/fora das lojas). Sem duplicar o que já veio da Steam/Epic. Capa 2:3, ícone quadrado, banner e logo são buscados **na internet** em várias fontes públicas sem chave, nesta ordem: artes oficiais da Steam (appid/nome, URLs exatas da CDN nova), catálogo da Epic, catálogo da GOG, Wikipedia/Wikimedia e, como último recurso, busca de imagens na web (DuckDuckGo/Bing) pelo nome limpo do jogo ("MoonSweepers" → "Moon Sweepers"), validando proporção/tamanho para cada tipo de arte e guardando em cache as URLs que funcionaram. Arte que falhou — ou que só tem URL "chutada" da CDN da Steam sem comprovação — é tentada de novo a cada **Atualizar** da Biblioteca (antes esse chute ficava guardado no cache e o jogo preso no placeholder; corrigido na v0.4.7). A busca de imagens pode ocasionalmente trazer arte de outro jogo parecido — corrija com **Trocar capa** (clique direito no jogo): a escolha manual é lembrada e vence a busca automática. Dá para remover um jogo da biblioteca sem desinstalar (a remoção é lembrada e a varredura não o traz de volta). O botão **+ Jogo** continua como alternativa manual.
- **DLC não é jogo separado:** itens cujo tipo confirmado é DLC (loja/conta) somem da grade e aparecem dentro dos detalhes do jogo base. Jogo de verdade com nome parecido, sem confirmação de tipo, continua na biblioteca.
- Abrir: Steam usa `steam://rungameid/<appid>`, Epic usa a URI do Epic Games Launcher, manual abre o executável direto. O launcher minimiza ao abrir o jogo.

### Navegação
Abas **Recentes** (só os últimos jogados, home estilo PS5 com painel lateral de jogar/horas/FPS/conquistas), **Biblioteca** (grade com todos os jogos) e **Favoritos**. Filtros por loja (Steam/Epic/Fora das lojas) aparecem automaticamente só se houver jogo daquela biblioteca. **Clique esquerdo num jogo abre a página dele** (banner, Jogar/Instalar, Favoritar, horas, última sessão/FPS, conquistas completas e DLCs; **Esc** ou Voltar retorna); **clique direito** abre o menu do jogo (jogar/instalar direto, favoritar, atualizar conquistas, trocar capa, remover quando é jogo de fora/manual). Nos Recentes, o ícone selecionado cresce e os vizinhos deslizam para os lados abrindo espaço, estilo PS5 — sem sobrepor e sem a tela pular. Cada aba lembra a própria seleção. Setas + **Enter** abre a página do jogo, **F** favorita, roda do mouse rola a fileira. O botão **Atualizar** fica na própria Biblioteca e reescaneia/sincroniza tudo. Conquistas aparecem só na página do jogo e no painel lateral dos Recentes (nada de barra nos cards). Sem sessões ainda, Recentes mostra a biblioteca com um aviso discreto.

### Sessões e tempo de jogo
Ao abrir um jogo pelo launcher, ele procura o processo do jogo combinando vários sinais: processos novos que surgem após o clique, caminho dentro da pasta de instalação, nome conhecido do executável, janela em primeiro plano e filhos do launcher/anticheat do jogo (é o caso do Zenless Zone Zero, cujo executável real não é o do manifesto). Assim que qualquer sinal forte confirma, as horas contam **desde o clique**, são gravadas durante a sessão e param quando o processo some. Se nada confirmar em até 3 minutos, a sessão é marcada como não monitorada — sem inventar tempo.

### Overlay de FPS (F9) e resumo da sessão
- **F9** mostra/esconde um overlay transparente com FPS, ms por quadro e tempo de sessão — **só durante uma sessão de jogo aberta pelo launcher** (inclusive enquanto ele ainda está procurando o processo do jogo); com o launcher aberto sem jogo, o F9 não faz nada. Como o atalho global nem sempre recebe a tecla dentro do jogo, durante a sessão um observador leve lê o estado físico da tecla F9 (sem injetar nada no jogo) e alterna o overlay por cima, sem roubar o foco. Ele não captura cliques.
- A medição é real, feita pelo **PresentMon 2.6.1 da Intel** (incluído no pacote, licença MIT em `resources\presentmon\LICENSE.txt`), que lê eventos ETW do Windows **sem injetar nada no jogo** — mais seguro para anti-cheat.
- Ao fechar o jogo, o **Resumo da última sessão** (na página do jogo e no painel dos Recentes, só se já tiver jogado pelo launcher) mostra FPS médio, **1% low**, ms médio por quadro, tempo da sessão, conquistas desbloqueadas naquela sessão, travadinhas e dicas (ex.: GPU saturada → baixar sombras/resolução ou usar DLSS/FSR; limite de CPU → fechar apps em segundo plano; estável → “já está bom”).
- **Se a medição falhar, o overlay e o resumo dizem o motivo exato** (sem permissão de administrador p/ ETW, tela cheia exclusiva sem quadros, processo não achado etc.) — nunca mostra FPS inventado. Se o jogo trocar de processo (launcher → jogo), a medição recaptura sozinha no processo novo.

Recomendações para o overlay aparecer e medir bem:
- Use o jogo em **tela cheia sem bordas** (borderless). Em tela cheia exclusiva, alguns jogos escondem overlays externos.
- Se o PresentMon não capturar (permissão de ETW), feche o launcher e abra com **botão direito → Executar como administrador**.
- Jogue pelo menos alguns minutos: amostras com menos de 30 quadros não viram resumo.

### Conquistas
- Na página do jogo elas aparecem como na Steam/Hydra: ícone colorido nas feitas (com data), ícone cinza nas não feitas, nome e descrição, ocultas mascaradas e contador real no topo. Jogo sem conquistas mostra só um texto curto dizendo isso.
- **Steam:** com a conta conectada (só logar na página oficial), conquistas e progresso vêm da sua conta Steam, sem chave nenhuma. Ao conectar, o app também abre uma vez o login oficial da Steam Community na mesma sessão guardada, porque biblioteca (loja) e conquistas (Community) são sessões separadas — era isso que fazia a biblioteca aparecer sem conquistas. Se o perfil estiver privado ou a sessão expirar, o painel diz exatamente isso em vez de ficar mudo. **Nunca informe sua senha no launcher** — o login é sempre na página oficial da Steam.
- **Fora das lojas (estilo Hydra):** o launcher lê, **somente leitura**, os arquivos locais que emuladores comuns escrevem (Goldberg/GSE, CODEX, RUNE, EMPRESS, OnlineFix, SmartSteamEmu, SKIDROW e similares), os arquivos dentro da pasta do jogo e as conquistas que o próprio Hydra guarda no AppData dele, casando pelo appid (inclusive o appid detectado na pasta do jogo, ex.: `steam_appid.txt`). Desbloqueio novo durante a sessão vira um aviso dentro do launcher. O **total** de conquistas vem do schema completo do jogo na Steam (página pública de conquistas, sem chave), cruzado com as desbloqueadas locais — bloqueadas aparecem com ícone na página do jogo. Se o total não vier de nenhuma fonte, o app mostra só "X desbloqueadas", nunca um denominador inventado (era o bug do "13/13" até a v0.4.5). Se nenhuma fonte tiver conquistas, o painel explica o motivo — nenhum dado é inventado.
- **Epic:** a API de conquistas da Epic exige dados por jogo que o cliente do launcher não tem de forma confiável; quando ela não responde, o app orienta usar o overlay da Epic (Shift+F3) em vez de inventar progresso.

## Stack escolhida e por quê

**Electron 35** com **instalador NSIS** (electron-builder, instalação por usuário) e pasta portátil alternativa (@electron/packager) + **atualizador próprio** (manifesto `update.json` + `app.asar` em base64 no repositório, com conferência de SHA-256). A configuração do electron-builder e o workflow do GitHub Actions continuam no projeto como alternativa, mas a atualização não depende mais deles — as execuções do Actions ficaram presas na fila na conta nova, então o caminho leve e direto venceu.

- Neste ambiente havia Node.js, mas **não** havia .NET SDK nem Rust/cargo instalados. WPF com `EnableWindowsTargeting` e Tauri com `cargo-xwin` exigiriam instalar toolchains pesados e ainda assim têm atritos de cross-compile (WPF/WinUI e WebView2 no Tauri).
- Electron empacota o executável Windows de forma confiável a partir do Linux, e a interface PS5 (animações, hero nítido, cards) é natural em HTML/CSS.
- O preço é o tamanho: a pasta tem ~286 MB (runtime do Chromium). Para um launcher pessoal, é aceitável nesta v1; migrar para Tauri depois é um caminho de otimização.
- O executável não é assinado (sem certificado pago), por isso o SmartScreen avisa. O pacote é gerado a partir do Linux com o @electron/packager; como a integração daqui só envia arquivos de texto ao repositório, a atualização viaja como `app.asar` em base64 (texto), e o ZIP completo é entregue direto ao Erik quando necessário.

## Limitações conhecidas (v0.4.8)

- Não foi testado em um Windows real pelo desenvolvedor (ambiente de build é Linux): detecção, F9 global, PresentMon e abertura via URIs precisam da sua validação no PC. Relate o que acontecer que ajustamos.
- A integração com a conta Epic é não oficial e pode quebrar se a Epic mudar o sistema de login/biblioteca.
- Conquistas da Epic podem não sincronizar (limitação da API dela); as da Steam dependem da sessão da conta continuar válida (se expirar, é só conectar de novo); as de fora das lojas dependem de o emulador gravar os arquivos locais.
- A varredura é propositalmente conservadora fora das pastas de jogos (para não poluir a biblioteca com utilitários): um jogo exótico fora dessas pastas e sem correspondência na loja Steam pode não entrar sozinho — use o botão **+ Jogo**. Ela também pode esconder uma edição homônima ao deduplicar pelo nome.
- O overlay pode não aparecer em tela cheia exclusiva; use tela cheia sem bordas (borderless).
- A medição de FPS pode exigir executar como administrador, dependendo das permissões ETW do PC.
- Sem assinatura digital: SmartScreen avisa na primeira abertura do instalador e do app (Mais informações → Executar assim mesmo). O instalador é gerado a partir do Linux (electron-builder/NSIS) e também não foi testado em Windows real pelo desenvolvedor: instalar, abrir pelo atalho e atualizar/reabrir são os testes que só o PC do Erik prova.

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
npm run dist:win  # pasta portátil + Lume-Launcher-Setup.exe (instalador NSIS)
```

`npm run dist:win` gera a pasta portátil (`npm run package:win`, com o PresentMon de `vendor/presentmon`, garantido por `scripts/prepare-presentmon.js` com SHA-256 conferido), o ícone (`scripts/prepare-icon.js`, a partir de `build/icon.ico.b64`) e compila o instalador `Lume-Launcher-Setup.exe` a partir de `build/installer.nsi` via `scripts/build-installer.js` (makensis; o NSIS do electron-builder exige wine fora do Windows só para gerar o desinstalador, por isso o script próprio — a configuração do electron-builder continua no `package.json` como alternativa para build no Windows).

### Publicar uma versão nova (fluxo de atualização)

1. Suba a versão no `package.json` — e no `package-lock.json`, via `npm install --package-lock-only`.
2. Rode os testes (`npm test`) e reempacote a pasta portátil (`npm run package:win`, que minifica o código via `scripts/build-app.js` — o fonte em `src/` continua legível).
3. Gere `updates/app.asar.b64` a partir do `resources/app.asar` do pacote: **gzip do asar (zopfli quando o payload encostar no limite de envio de ~128 KB do repositório; continua sendo gzip comum), depois base64** (formato desde a v0.3.3; manifesto com `"encoding": "gzip"` e `sha256` do asar **descompactado**). Atualize o `update.json`: `version`, `notes` em pt-BR, `asarUrl`, `sha256`, `encoding` e `minVersion` quando a versão exigir um atualizador mais novo. Confira que o payload descompacta para um arquivo com o mesmo SHA-256.
4. Envie ao repositório os arquivos alterados, incluindo `update.json` e `updates/app.asar.b64`. Quem já tem o launcher recebe a atualização na próxima abertura (ou pelo botão **Verificar atualizações**).

A atualização automática só funciona na versão **empacotada** (não em `npm start`). Se a versão nova exigir runtime/arquivos novos além do código do app, use o campo `minVersion` do manifesto para forçar o download do pacote completo em versões antigas demais.
