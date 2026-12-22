@echo off
setlocal
cd /d "%~dp0"
node server/launch.mjs --private %*
if errorlevel 1 pause
