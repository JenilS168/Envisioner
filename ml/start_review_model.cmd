@echo off
setlocal
cd /d "%~dp0.."
"ml_env2\Scripts\python.exe" -B -X utf8 -W "ignore:'cgi' is deprecated:DeprecationWarning" "ml\server.py" --checkpoint "ml\models\envisioner_review.pkl" --port 7437
set "modelExitCode=%errorlevel%"
if not "%modelExitCode%"=="0" pause
exit /b %modelExitCode%
