@echo off
echo ====================================
echo  AGENT LOCAL - MONITORAMENTO DE IP
echo ====================================
echo.

REM Verificar se Node.js está instalado
node --version >nul 2>&1
if errorlevel 1 (
    echo ❌ Node.js não encontrado!
    echo.
    echo Por favor, instale Node.js:
    echo https://nodejs.org/
    echo.
    pause
    exit /b 1
)

echo ✅ Node.js detectado:
node --version
echo.

REM Verificar se agent.js existe
if not exist agent.js (
    echo ❌ Arquivo agent.js não encontrado!
    echo.
    echo Para baixar o agent, acesse:
    echo http://localhost:3000/agent/download
    echo.
    echo Ou execute: curl -o agent.js http://localhost:3000/agent/download
    echo.
    pause
    exit /b 1
)

echo ✅ Agent encontrado!
echo.

REM Definir variáveis padrão
set PROBE_ID=%COMPUTERNAME%
set PROBE_LOCATION=Rede Local
set SERVER_URL=http://localhost:3000

REM Permitir customização via argumentos
if not "%1"=="" set "SERVER_URL=%1"
if not "%2"=="" set "PROBE_ID=%2"
if not "%3"=="" set "PROBE_LOCATION=%3"

echo 🚀 Iniciando Agent Local...
echo.

REM Executar o agent
node agent.js

echo.
echo 🛑 Agent finalizado.
pause