@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "WSLEXE=%SystemRoot%\System32\wsl.exe"
if exist "%SystemRoot%\Sysnative\wsl.exe" set "WSLEXE=%SystemRoot%\Sysnative\wsl.exe"
if not exist "%WSLEXE%" goto missing
"%WSLEXE%" -d Ubuntu-24.04 --exec /bin/bash ./deploy/start-wsl.sh
if not "%errorlevel%"=="0" goto failed
popd
pause
exit /b 0
:missing
echo Потрібен WSL 2 з Ubuntu. Дивіться інструкцію Windows у README.md.
goto end
:failed
echo Перевірте наявність Ubuntu-24.04 у WSL 2 та розділ Windows у README.md.
:end
popd
pause
exit /b 1
