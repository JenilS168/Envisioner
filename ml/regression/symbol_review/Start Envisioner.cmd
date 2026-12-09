@echo off
setlocal
cd /d "%~dp0"
if defined ENVISIONER_PYTHON goto run
set "ENVISIONER_PYTHON=D:\Envisioner\ml_env2\Scripts\python.exe"
:run
"%ENVISIONER_PYTHON%" -B -X utf8 "%~dp0launch.py"
if errorlevel 1 pause
