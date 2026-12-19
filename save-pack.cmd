@echo off
cd /d "%~dp0"
echo.
echo 1. Copy the generated JSON first (Ctrl+C).
echo 2. Then type a file name below, for example eng201-2021
echo.
set /p NAME=File name: 
echo.
call npm run questions:save -- %NAME%
echo.
pause
