@echo off
rem Updates this extension folder from GitHub. Double-click it. Keeps secret.js (the store key).
echo Updating the All Seeing Inventory extension...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$u='https://raw.githubusercontent.com/bigbrothercomics/card-inventory/main/extension-updater/Update.ps1?t='+[guid]::NewGuid().ToString('N'); [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; & ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing $u).Content)) -Target '%~dp0.'"
echo.
pause
