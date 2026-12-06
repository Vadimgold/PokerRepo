@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node local.mjs
if errorlevel 1 pause
