@echo off
setlocal
cd /d "%~dp0"
title Cem
set "NODE_OPTIONS="
set "NODE_PATH="
if not exist ".cem\node\node.exe" (
    echo Getting a private copy of Node 22 for Cem...
    powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';New-Item -ItemType Directory -Force '.cem\node' | Out-Null;Invoke-WebRequest -UseBasicParsing 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip' -OutFile '.cem\node.zip';if([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes('.cem\node.zip'))).Replace('-','') -ne '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'){throw 'Download check failed'};tar.exe -xf .cem\node.zip -C .cem\node --strip-components 1;exit $LASTEXITCODE"
    if errorlevel 1 goto failed
)
set "PATH=%CD%\.cem\node;%PATH%"
".cem\node\node.exe" launch.mjs %*
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo Cem could not start. See the message above. Your saved data is still in this folder.
pause
exit /b 1
