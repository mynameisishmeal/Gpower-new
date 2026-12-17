@echo off
title Gpower CRM - Send Desktop Update
cd /d "%~dp0"

echo.
echo Starting automated desktop release assistant...
echo.
call node scripts\release.js %*
if errorlevel 1 (
    echo.
    echo Release did not complete. Review the message above.
    pause
    exit /b 1
)

echo.
pause
