@echo off
title Gpower CRM
color 0A
cd /d "%~dp0"

echo Starting Gpower CRM...

netstat -ano | findstr /R ":3000[ ] .*LISTENING" >nul 2>&1
if %errorlevel% equ 0 (
    echo Server already running. Opening browser...
    start "" http://localhost:3000
    timeout /t 1 >nul
    exit /b 0
)

if not exist "node_modules\" call npm install --silent
if not exist ".next\BUILD_ID" call npm run build

echo Server starting at http://localhost:3000
start /b cmd /c "timeout /t 3 >nul && start "" http://localhost:3000"

call npm run start
