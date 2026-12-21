@echo off
rem IMXD Site Studio: double-click to start the local editor.
title IMXD Site Studio
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and try again. & pause & exit /b 1)
if not exist node_modules (
  echo First run: installing the studio, this takes a few seconds...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
node server.mjs
pause
