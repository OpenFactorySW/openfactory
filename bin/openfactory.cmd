@echo off
rem OpenFactory control script for Windows. See bin\openfactory.ps1.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0openfactory.ps1" %*
exit /b %ERRORLEVEL%
