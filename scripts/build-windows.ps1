# Build no Windows (alternativa, se quiser recompilar aí)
$ErrorActionPreference = "Stop"
npm install
npm test
npm run package:win
Write-Host "Pacote em dist\Lume Launcher-win32-x64\Lume Launcher.exe"
