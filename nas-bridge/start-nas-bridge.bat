@echo off
setlocal
cd /d "%~dp0"
title LeIeL Cinema NAS Bridge
echo LeIeL Cinema NAS-Hid indul a 8787-es porton...
echo A TV-nek ugyanazon a Wi-Fi halozaton kell lennie.
echo Lejatszo: http://localhost:8787/app
echo Vezerlopult: http://localhost:8787/dashboard
echo Bezarashoz nyomj Ctrl+C-t.
echo.
node "%~dp0server.mjs"
if errorlevel 1 pause
