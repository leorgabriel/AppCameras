@echo off
rem CamApp - inicia o servidor neste Windows. Basta dar dois cliques.
rem Para fixar outro IP ou porta, defina CAMAPP_HOST / CAMAPP_PORT antes de rodar.
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title CamApp

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  O Node.js nao esta instalado. Abra o PowerShell e rode:
  echo.
  echo      winget install OpenJS.NodeJS.LTS Gyan.FFmpeg
  echo.
  echo  Depois feche esta janela e abra o iniciar-camapp.cmd de novo.
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*") do for /d %%B in ("%%D\ffmpeg-*") do set "PATH=%%B\bin;%PATH%"
)

where openssl >nul 2>nul
if errorlevel 1 if exist "%ProgramFiles%\Git\usr\bin\openssl.exe" set "PATH=%PATH%;%ProgramFiles%\Git\usr\bin"

if not exist node_modules (
  echo  Instalando dependencias, so na primeira vez...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)

if not defined CAMAPP_HOST (
  for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress"`) do set "CAMAPP_HOST=%%I"
)
if not defined CAMAPP_HOST set "CAMAPP_HOST=127.0.0.1"
if not defined CAMAPP_PORT set "CAMAPP_PORT=8080"
if not defined CAMAPP_DATA set "CAMAPP_DATA=data"

set "URL=https://%CAMAPP_HOST%:%CAMAPP_PORT%"
if "%CAMAPP_HOST%"=="127.0.0.1" set "URL=http://127.0.0.1:%CAMAPP_PORT%"

echo.
echo  ============================================================
echo   CamApp
echo   Abra no PC ou no celular (mesma rede Wi-Fi):  %URL%
echo   O navegador vai avisar do certificado: clique em
echo   "Avancado" e "Continuar". E normal, o certificado e seu.
echo   Para desligar o CamApp, feche esta janela.
echo  ============================================================
echo.

rem Mostra a senha do primeiro acesso e abre o navegador assim que o servidor subir.
start "" /b powershell -NoProfile -Command "$f=Join-Path $env:CAMAPP_DATA 'access.json'; for($i=0;$i -lt 60 -and -not (Test-Path $f);$i++){Start-Sleep -Milliseconds 500}; if(Test-Path $f){$p=(Get-Content $f -Raw | ConvertFrom-Json).password; Write-Host ''; Write-Host ('  Primeiro acesso -> usuario: admin   senha: ' + $p) -ForegroundColor Cyan; Write-Host '  Depois de entrar, troque a senha no menu (Trocar senha).'; Write-Host ''}; Start-Sleep 2; Start-Process '%URL%'"

call npm start
pause
