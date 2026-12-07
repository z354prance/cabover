@echo off
rem Starts Cabover on this computer. Leave this window open while you use it.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get version 22 or newer ^(LTS^) from https://nodejs.org, then run this again.
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 22 (
  echo Cabover needs Node.js 22 or newer. Update it from https://nodejs.org.
  pause
  exit /b 1
)
if "%DATA_DIR%"=="" set "DATA_DIR=%~dp0data"
if "%PORT%"=="" set PORT=8080
set NODE_NO_WARNINGS=1
echo Cabover is starting. Open http://localhost:%PORT% in your browser.
echo From a phone on the same Wi-Fi, use the IPv4 address that "ipconfig" shows for this computer, port %PORT%.
echo Close this window to stop Cabover.
node src\index.js
pause
