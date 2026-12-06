@echo off
setlocal
where py.exe >nul 2>&1
if errorlevel 1 goto python_missing
py.exe -3.12 -c "import tkinter" >nul 2>&1
if errorlevel 1 goto python_missing
where pyw.exe >nul 2>&1
if not errorlevel 1 (
  start "" pyw.exe -3.12 "%~dp0launcher.py"
  exit /b
)
py.exe -3.12 "%~dp0launcher.py"
if errorlevel 1 pause
exit /b

:python_missing
echo Install Python 3.12 x64 with the Python launcher and Tcl/Tk, then open MOVALYT.cmd again.
pause
