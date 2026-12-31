@echo off
setlocal
cd /d "%~dp0nas-bridge"
title LeIeL Cinema NAS Bridge
echo LeIeL Cinema NAS-Hid indul a 8787-es porton...
echo A TV-nek ugyanazon a Wi-Fi halozaton kell lennie.
echo Bezarashoz nyomj Ctrl+C-t.
echo.
node "%~dp0nas-bridge\server.mjs"
if errorlevel 1 pause
