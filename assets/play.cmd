@echo off
chcp 65001 >nul
cd /d "%~dp0"
python -X utf8 "__SKILL__/scripts/cut.py" play .
if errorlevel 1 pause
