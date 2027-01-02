@echo off
setlocal
cd /d "%~dp0"
if exist "%ProgramFiles%\Java\jdk-21\bin\javac.exe" set "JAVA_HOME=%ProgramFiles%\Java\jdk-21"
if exist "%JAVA_HOME%\bin\java.exe" set "PATH=%JAVA_HOME%\bin;%PATH%"
set "MAP_SWITCH=-WithMap"
where.exe SqlLocalDB.exe >nul 2>&1
if errorlevel 1 (
  echo SQL Server LocalDB was not found. Starting the portal with sample data.
  set "MAP_SWITCH="
)
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0personnel\Start-Staff.ps1" %MAP_SWITCH%
if errorlevel 1 (
  echo Startup failed. Check README.md, JDK 21, Maven, MySQL and SQL Server 2019 LocalDB.
  pause
  exit /b 1
)
