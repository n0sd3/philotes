@echo off
rem Philotes launcher for Windows. Everything stays inside this folder.
setlocal
title Philotes
rem pushd (not cd) so that a network path works too; it is undone when the script ends.
pushd "%~dp0"
if errorlevel 1 (
  echo Philotes cannot open its own folder: "%~dp0"
  pause
  exit /b 1
)
if not exist "runtime\node.exe" goto broken
if not exist "app\server\dist\main.js" goto broken
rem Settings left in this computer's environment by other programs must not change how Philotes runs:
rem without them it uses the database inside this folder and answers only on this computer.
set "DATABASE_URL="
set "SECRET_KEY="
set "HOST="
set "PORT="
set "NODE_ENV="
set "NODE_OPTIONS="
set "TRUST_PROXY="
set "WEB_DIST="
set "DATA_DIR=%CD%\data"
if not defined PHILOTES_OPEN_BROWSER set "PHILOTES_OPEN_BROWSER=1"
"runtime\node.exe" "app\server\dist\main.js"
if errorlevel 1 (
  echo.
  echo Philotes stopped with an error. Read the message above.
  pause
  popd
  exit /b 1
)
rem Time to read the last line (for example "Philotes is already running at ...") before the window closes.
timeout /t 3 /nobreak >nul 2>&1
popd
exit /b 0

:broken
echo.
echo Philotes is incomplete: runtime\node.exe or the app folder is missing.
echo The ZIP was probably not extracted completely. Extract the whole ZIP again.
echo.
pause
popd
exit /b 1
