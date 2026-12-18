@echo off
setlocal
REM DXF to 3D STEP V8 launcher. Double-click this file. Keep the black window open while you use the tool.
REM The folder is never changed here (works from paths with spaces, Japanese names and network shares):
REM server.py is started by its full path and moves to its own folder by itself.
if not exist "%~dp0server.py" goto :no_server
set PORT=8773
set PY_EXE=
set PY_ARGS=

echo [1/2] Looking for Python...
if exist "C:\Windows\py.exe" set "PY_EXE=C:\Windows\py.exe"
if not defined PY_EXE if exist "%LOCALAPPDATA%\Programs\Python\Launcher\py.exe" set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Launcher\py.exe"
if not defined PY_EXE for /f "delims=" %%P in ('where py.exe 2^>nul') do if not defined PY_EXE set "PY_EXE=%%P"
if defined PY_EXE goto :have_launcher

REM No Python launcher (py.exe). Try every python.exe on PATH and take the first one that is Python 3.8 or later
REM (this skips the Microsoft Store placeholder and old versions).
for /f "delims=" %%P in ('where python.exe 2^>nul') do if not defined PY_EXE "%%P" -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >nul 2>&1 && set "PY_EXE=%%P"
if not defined PY_EXE goto :no_python
goto :py_found

:have_launcher
REM NOTE: %ERRORLEVEL% inside ( ) blocks is expanded at parse time, so use goto + "if errorlevel".
"%PY_EXE%" -3.14 --version >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=-3.14& goto :py_found )
"%PY_EXE%" -3.13 --version >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=-3.13& goto :py_found )
"%PY_EXE%" -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >nul 2>&1
if not errorlevel 1 ( set PY_ARGS=& goto :py_found )
goto :no_python

:py_found
echo Using Python:
"%PY_EXE%" %PY_ARGS% --version
echo.
echo [2/2] Starting the tool. Microsoft Edge opens by itself in a few seconds.
echo       KEEP THIS WINDOW OPEN while you use the tool. Close this window when you finish.
echo.
"%PY_EXE%" %PY_ARGS% "%~dp0server.py" %PORT% --open-edge
if errorlevel 1 echo [ERROR] The tool could not start. Read the message above.
pause
exit /b 0

:no_server
echo [ERROR] server.py was not found next to start_v8.bat.
echo         You may have started this file from inside the zip.
echo         Right-click the zip file, choose "Extract All", then open the extracted
echo         folder and double-click start_v8.bat there.
pause
exit /b 1

:no_python
echo [ERROR] Python 3.8 or later could not be started on this PC.
echo         Looked for: C:\Windows\py.exe, the per-user Python Launcher,
echo         and "py.exe" / "python.exe" on PATH.
echo         Ask your IT administrator to install Python 3.13 or later.
pause
exit /b 1
