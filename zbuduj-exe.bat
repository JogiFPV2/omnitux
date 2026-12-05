@echo off
cd /d "%~dp0"
rem Instaluje zaleznosci, gdy brakuje node_modules albo nowych pakietow (adm-zip od 0.5.0).
if not exist node_modules\adm-zip call npm install
if not exist node_modules\electron\dist\electron.exe node node_modules\electron\install.js
call npm run dist
echo.
echo Pliki exe sa w najnowszym folderze w dist:
dir /b /ad /o-d dist
pause
