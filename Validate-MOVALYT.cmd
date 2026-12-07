@echo off
setlocal
py -3.12 "%~dp0scripts\run_hold_validation.py" %*
set "MOVALYT_EXIT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %MOVALYT_EXIT%
