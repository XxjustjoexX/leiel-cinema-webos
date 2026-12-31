@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title LeIeL Cinema TV telepites

echo ============================================
echo  LeIeL Cinema 1.5.1 telepites LG webOS TV-re
echo ============================================
echo.
echo 1. A TV-n kapcsold be a Developer Mode alkalmazast.
echo 2. Kapcsold be a Dev Mode Status kapcsolot.
echo 3. Jegyezd fel a TV IP-cimet es a 6 jegyu kodot.
echo 4. A TV es ez a gep legyen ugyanazon a Wi-Fi / LAN halozaton.
echo.

set "IPK=%~dp0com.levente.leielplayer_1.5.1_all.ipk"
if not exist "%IPK%" (
  echo HIBA: Nem talalom az IPK fajlt:
  echo   %IPK%
  pause
  exit /b 1
)

set "ARES_INSTALL="
set "ARES_SETUP="
set "ARES_NOVACOM="
set "ARES_LAUNCH="
where ares-install >nul 2>&1 && set "ARES_INSTALL=ares-install" && set "ARES_SETUP=ares-setup-device" && set "ARES_NOVACOM=ares-novacom" && set "ARES_LAUNCH=ares-launch"
if not defined ARES_INSTALL if exist "%~dp0..\node_modules\.bin\ares-install.cmd" (
  set "ARES_INSTALL=%~dp0..\node_modules\.bin\ares-install.cmd"
  set "ARES_SETUP=%~dp0..\node_modules\.bin\ares-setup-device.cmd"
  set "ARES_NOVACOM=%~dp0..\node_modules\.bin\ares-novacom.cmd"
  set "ARES_LAUNCH=%~dp0..\node_modules\.bin\ares-launch.cmd"
)
if not defined ARES_INSTALL if exist "%~dp0..\webos-tv-cli\node_modules\.bin\ares-install.cmd" (
  set "ARES_INSTALL=%~dp0..\webos-tv-cli\node_modules\.bin\ares-install.cmd"
  set "ARES_SETUP=%~dp0..\webos-tv-cli\node_modules\.bin\ares-setup-device.cmd"
  set "ARES_NOVACOM=%~dp0..\webos-tv-cli\node_modules\.bin\ares-novacom.cmd"
  set "ARES_LAUNCH=%~dp0..\webos-tv-cli\node_modules\.bin\ares-launch.cmd"
)

if not defined ARES_INSTALL (
  echo A webOS CLI nincs a PATH-on. Telepitem npm-mel, ha a Node.js elerheto...
  where npm >nul 2>&1
  if errorlevel 1 (
    echo HIBA: Nincs ares-install es nincs npm.
    echo Telepitsd a Node.js-t, majd: npm install -g @webosose/ares-cli
    echo Vagy huzd ra az IPK-t a webOS Dev Manager ablakara.
    pause
    exit /b 1
  )
  call npm install -g @webosose/ares-cli
  where ares-install >nul 2>&1
  if errorlevel 1 (
    echo HIBA: Az ares-cli telepitese nem sikerult.
    pause
    exit /b 1
  )
  set "ARES_INSTALL=ares-install"
  set "ARES_SETUP=ares-setup-device"
  set "ARES_NOVACOM=ares-novacom"
  set "ARES_LAUNCH=ares-launch"
)

set /p TVIP=TV IP-cim (pelda: 192.168.1.20): 
set /p TVCODE=Developer Mode 6 jegyu kod: 

if "%TVIP%"=="" (
  echo HIBA: Nincs TV IP-cim.
  pause
  exit /b 1
)
if "%TVCODE%"=="" (
  echo HIBA: Nincs 6 jegyu kod.
  pause
  exit /b 1
)

echo.
echo Eszkoz beallitasa: %TVIP%
call "%ARES_SETUP%" --remove leieltv >nul 2>&1
call "%ARES_SETUP%" --add leieltv -i "username=prisoner" -i "host=%TVIP%" -i "port=9922" -i "passphrase=%TVCODE%" -i "privatekey=leieltv_webos" -i "description=LeIeL Cinema TV"
if errorlevel 1 (
  echo HIBA: Az eszkoz hozzaadasa nem sikerult.
  pause
  exit /b 1
)

echo Kulcs lekerese a TV-rol...
call "%ARES_NOVACOM%" --device leieltv --getkey
if errorlevel 1 (
  echo HIBA: A 6 jegyu kod vagy a kapcsolat nem megfelelo.
  echo Ellenorizd, hogy a Developer Mode Key Server be van-e kapcsolva.
  pause
  exit /b 1
)

echo Telepites: %IPK%
call "%ARES_INSTALL%" --device leieltv "%IPK%"
if errorlevel 1 (
  echo HIBA: A telepites nem sikerult.
  pause
  exit /b 1
)

echo Inditas...
call "%ARES_LAUNCH%" --device leieltv com.levente.leielplayer

echo.
echo Kesz. A LeIeL Cinema 1.5.1 fent van a TV-n.
echo A Kodi alkalmazast ez a szkript nem torli.
pause
