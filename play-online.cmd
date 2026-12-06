@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto missingnode
where cloudflared >nul 2>nul
if errorlevel 1 goto missingtunnel
node quick-game.mjs
pause
exit /b
:missingnode
echo Install Node.js 24 LTS, then open this file again.
pause
exit /b 1
:missingtunnel
echo Install Cloudflare Tunnel with this PowerShell command, then reopen this file:
echo winget install --id Cloudflare.cloudflared --exact
pause
exit /b 1

