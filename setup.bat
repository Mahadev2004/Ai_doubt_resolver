@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node -e "const major = Number(process.versions.node.split('.')[0]); process.exit(major >= 24 && major < 27 ? 0 : 1)"
if errorlevel 1 (
  echo Cly requires Node.js 24, 25 or 26. Install Node.js 24 LTS and try again.
  pause
  exit /b 1
)
node scripts\setup.mjs
set "cly_setup_exit=%errorlevel%"
if not "%cly_setup_exit%"=="0" echo Setup did not finish. Read the message above.
pause
exit /b %cly_setup_exit%
