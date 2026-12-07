@echo off
setlocal
cd /d "%~dp0.."
"ml_env2\Scripts\python.exe" -B -X utf8 "ml\server.py" --checkpoint "ml\models\envisioner_review.pkl" --port 7437
if errorlevel 1 pause
