@echo off
title ClimbLoop draft companion
cd /d "%~dp0..\.."
node --import tsx desktop/companion/main.ts %*
if errorlevel 1 pause
