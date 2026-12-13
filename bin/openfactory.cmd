@echo off
rem Control de OpenFactory en Windows. Ver bin\openfactory.ps1.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0openfactory.ps1" %*
exit /b %ERRORLEVEL%
