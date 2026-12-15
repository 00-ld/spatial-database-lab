@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0personnel\Start-Staff.ps1" -WithMap
if errorlevel 1 (
  echo Startup failed. Check README.md, JDK 21, Maven, MySQL and SQL Server 2019 LocalDB.
  pause
  exit /b 1
)
