; Instalador do Lume Launcher (NSIS, compilado com makensis no Linux).
;
; Por que script próprio em vez do NSIS do electron-builder: o
; electron-builder, fora do Windows, usa wine para executar o stub que
; gera o desinstalador — e não há wine no ambiente de build. Este script
; produz o mesmo resultado que o Erik pediu (app instalado como Steam/
; Epic): instalação por usuário sem administrador, atalhos na Área de
; Trabalho e no Menu Iniciar, entrada em "Aplicativos instalados" com
; desinstalador e abertura do launcher ao terminar.
;
; Uso: makensis -DPAYLOAD_DIR=<pasta do app> -DOUT_FILE=<Setup.exe> \
;        -DAPP_VERSION=0.4.3 build/installer.nsi
; PAYLOAD_DIR é a pasta portátil gerada pelo electron-packager (a mesma
; do ZIP), então o app.asar instalado é idêntico ao da atualização leve.
; Os dados do usuário (%APPDATA%\Lume Launcher) nunca são tocados:
; instalar por cima, atualizar e desinstalar preservam tudo.

Unicode True
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!ifndef APP_VERSION
  !define APP_VERSION "0.4.3"
!endif
!ifndef PAYLOAD_DIR
  !error "Defina PAYLOAD_DIR com a pasta do app (electron-packager)"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "Lume-Launcher-Setup.exe"
!endif

!define APP_NAME "Lume Launcher"
!define APP_EXE "Lume Launcher.exe"
!define PUBLISHER "Lume"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lume Launcher"
!define APP_KEY "Software\Lume Launcher"

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
; Por usuário, sem administrador: %LocalAppData%\Programs\Lume Launcher
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${APP_KEY}" "InstallLocation"
BrandingText "${APP_NAME} ${APP_VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "Instalador do ${APP_NAME}"
VIAddVersionKey "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey "ProductVersion" "${APP_VERSION}.0"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o ${APP_NAME} agora"
!define MUI_FINISHPAGE_LINK "Página do projeto no GitHub"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/Erikkkkjk/Lume-Launcher"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "PortugueseBR"
!insertmacro MUI_LANGUAGE "English"

; Fecha o launcher (e ajudantes órfãos) antes de sobrescrever arquivos.
; Antes, o instalador só pedia p/ fechar na mão e, se algum processo
; ficasse vivo (overlay/F9/PresentMon órfãos, app escondido na tray),
; a instalação morria com o erro cru "Erro ao abrir o arquivo para
; gravação". Agora: avisa, encerra a árvore do processo com taskkill
; /T (leva os ajudantes junto) e confere até a janela sumir. Em modo
; silencioso (/S), encerra sem perguntar. PresentMon.exe órfão também
; é encerrado: é o ajudante que o próprio launcher lança e ele trava
; o arquivo em resources\presentmon.
!macro CloseLauncher UN
Function ${UN}CloseLauncher
  FindWindow $0 "" "${APP_NAME}"
  ${If} $0 <> 0
    IfSilent killIt
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION \
      "O ${APP_NAME} está aberto. Clique em OK para fechar o launcher e continuar, ou Cancelar para sair." \
      IDOK killIt
    Abort
    killIt:
  ${EndIf}
  ; Mesmo sem janela (tray/processo preso), tenta encerrar pelo nome.
  nsExec::ExecToLog 'taskkill /IM "${APP_EXE}" /T /F'
  Pop $1
  nsExec::ExecToLog 'taskkill /IM "PresentMon.exe" /F'
  Pop $1
  ; Espera a janela/processo liberar os arquivos (até ~5s).
  StrCpy $2 0
  waitLoop:
    FindWindow $0 "" "${APP_NAME}"
    ${If} $0 == 0
      Goto done
    ${EndIf}
    IntOp $2 $2 + 1
    ${If} $2 > 10
      IfSilent giveUp
      MessageBox MB_OK|MB_ICONSTOP "Não consegui fechar o ${APP_NAME}. Feche o launcher (inclusive o ícone perto do relógio) e rode o instalador de novo."
      giveUp:
      Abort
    ${EndIf}
    Sleep 500
    Goto waitLoop
  done:
  Sleep 300
FunctionEnd
!macroend
!insertmacro CloseLauncher ""
!insertmacro CloseLauncher "un."

Function .onInit
  Call CloseLauncher
FunctionEnd

Section "Instalar" SecInstall
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD_DIR}\*.*"

  ; Atalhos: Área de Trabalho e Menu Iniciar.
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Desinstalar ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Registro: onde está instalado + entrada em "Aplicativos instalados".
  WriteRegStr HKCU "${APP_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ; Tamanho aproximado instalado (KB), para a lista de aplicativos.
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"
SectionEnd

Function un.onInit
  Call un.CloseLauncher
FunctionEnd

Section "Uninstall"
  ; Só apaga a pasta se ela realmente for a do launcher (proteção contra
  ; InstallDir apontando para um lugar inesperado).
  ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
    RMDir /r "$INSTDIR"
  ${Else}
    DetailPrint "Pasta de instalação inesperada ($INSTDIR); nada foi apagado dela."
  ${EndIf}

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Desinstalar ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"

  ; Os dados do usuário em %APPDATA%\Lume Launcher são mantidos de
  ; propósito (favoritos, afazeres, sessões, contas conectadas).
  DetailPrint "Seus dados foram mantidos em %APPDATA%\${APP_NAME}."
SectionEnd
