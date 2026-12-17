@echo off
echo Cloning online database to local...

REM Provide ONLINE_URI via environment variable before running this script
if "%ONLINE_URI%"=="" (
    echo ERROR: ONLINE_URI environment variable is not set.
    echo Example: set ONLINE_URI=mongodb+srv://USER:PASS@HOST/DBNAME
    pause
    exit /b 1
)
if "%LOCAL_URI%"=="" set LOCAL_URI=mongodb://localhost:27017/mfvpos_local

echo Downloading from online database...
mongodump --uri="%ONLINE_URI%" --out=db_backup
if errorlevel 1 (
    echo ERROR: mongodump failed.
    pause
    exit /b 1
)

echo Restoring to local database...
mongorestore --uri="%LOCAL_URI%" --drop db_backup
if errorlevel 1 (
    echo ERROR: mongorestore failed.
    pause
    exit /b 1
)

echo Cleaning up...
rmdir /s /q db_backup

echo Database cloned successfully!
echo Update your .env.local to use: %LOCAL_URI%
pause
