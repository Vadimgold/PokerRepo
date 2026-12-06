@echo off
setlocal
cd /d "%~dp0"
node build.mjs
if errorlevel 1 goto failed
call npx --yes wrangler@4 deploy
if errorlevel 1 goto failed
call npx --yes wrangler@4 d1 migrations apply DB --remote
if errorlevel 1 goto failed
echo Poker is ready at the workers.dev URL printed above.
pause
exit /b 0
:failed
echo Deployment stopped. Read the message above before retrying.
pause
exit /b 1

