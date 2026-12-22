@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Install Node.js 24 LTS, then reopen this file. & pause & exit /b 1)
set "UPSTOX_ACCESS_TOKEN="
node server/launch.mjs --practice %*
if errorlevel 1 pause
