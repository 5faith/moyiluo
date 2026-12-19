@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动判题服务：http://127.0.0.1:8787/
start "" powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:8787/'"
node server.mjs
pause
