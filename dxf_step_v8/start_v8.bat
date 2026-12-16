@echo off
setlocal
cd /d "%~dp0"
set PORT=8773
set PY_EXE=C:\Windows\py.exe
set PY_ARGS=

echo [1/3] Checking Python launcher (%PY_EXE%)...
if not exist "%PY_EXE%" (
    echo [ERROR] %PY_EXE% was not found.
    pause
    exit /b 1
)

REM NOTE: %ERRORLEVEL% inside ( ) blocks is expanded at parse time, so use goto + "if errorlevel".
"%PY_EXE%" -3.14 --version >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=-3.14& goto :py_found )
"%PY_EXE%" -3.13 --version >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=-3.13& goto :py_found )
"%PY_EXE%" --version >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=& goto :py_found )
echo [ERROR] Failed to execute Python via %PY_EXE%.
"%PY_EXE%" -0p
pause
exit /b 1

:py_found
echo Using Python:
"%PY_EXE%" %PY_ARGS% --version

echo [2/3] Launching Microsoft Edge (http://127.0.0.1:%PORT%/index.html)...
REM Open Edge 2 seconds later so the server is already listening when the page loads.
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start msedge http://127.0.0.1:%PORT%/index.html"

echo [3/3] Starting V8 Local Server with Clipboard Bridge on http://127.0.0.1:%PORT% ...
echo (Press Ctrl+C to stop the server)
"%PY_EXE%" %PY_ARGS% server.py %PORT%
if errorlevel 1 echo [ERROR] Local server exited with an error ^(port %PORT% may already be in use^).
pause
