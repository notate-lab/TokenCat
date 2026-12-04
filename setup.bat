@echo off
cd /d %~dp0
node --use-system-ca setup-assets.mjs %* || node setup-assets.mjs %*
pause
