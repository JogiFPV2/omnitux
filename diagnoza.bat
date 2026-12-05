@echo off
cd /d "%~dp0"
echo Diagnoza trwa ok. 40 sekund...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0diagnoza.ps1"
echo Gotowe. Wynik w diagnoza.txt
pause
