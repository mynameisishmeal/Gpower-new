@echo off
title Gpower CRM - Desktop App (Dev)
color 0B
cd /d "%~dp0"

echo ===================================================
echo Starting Gpower CRM Desktop App (Development Mode)
echo ===================================================

if not exist "node_modules\" (
    echo Installing dependencies...
    call npm install
)

echo Launching Electron Desktop App...
call npm run electron:dev
