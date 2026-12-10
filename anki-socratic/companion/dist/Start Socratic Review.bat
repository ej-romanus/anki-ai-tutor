@echo off
cd /d "%~dp0"
echo Starting Socratic Review Companion (Claude, Gemini, ChatGPT - Zero API)...
node "%~dp0socratic-bridge.mjs"
pause
