@echo off
cd /d %~dp0
where node >nul 2>nul || (echo Node.js 18+ required & pause & exit /b)
start "" http://localhost:8000/
node serve.mjs
