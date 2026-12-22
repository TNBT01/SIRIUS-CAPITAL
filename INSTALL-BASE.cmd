@echo off
setlocal
cd /d "%~dp0"
node server/models.mjs base
if errorlevel 1 (echo Could not verify Base. Check the network and retry.) else (echo Kronos Base is ready. Open START.cmd.)
pause
