@echo off
title ClimbLoop overlay
cd /d "%~dp0..\.."
node --import tsx desktop/overlay/main.ts %*
if errorlevel 1 pause
