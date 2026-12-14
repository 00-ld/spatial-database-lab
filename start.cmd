@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0run.ps1" -Web
if errorlevel 1 (
  echo Startup failed. Check README.md and SQL Server 2019 LocalDB.
  pause
  exit /b 1
)
