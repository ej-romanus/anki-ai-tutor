@echo off
cd /d "%~dp0"
echo Starting Neurogenesis Bridge (Claude, Gemini, ChatGPT - Zero API)...
node "%~dp0socratic-bridge.mjs"
pause
