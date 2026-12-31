@echo off
setlocal
cd /d "%~dp0"
title LeIeL NAS Bridge
echo LeIeL NAS Bridge indul a 8787-es porton...
echo A TV-nek ugyanazon a Wi-Fi halozaton kell lennie.
echo Vezerlopult: http://localhost:8787/
echo Dupla kattintas utan a vezerlopult a bongeszoben nyilik meg.
echo Bezarashoz nyomj Ctrl+C-t.
echo.
if exist "%~dp0LeIeL-NAS-Bridge.exe" (
  "%~dp0LeIeL-NAS-Bridge.exe"
) else (
  node "%~dp0server.mjs"
)
if errorlevel 1 pause
