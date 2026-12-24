@echo off
title ClimbLoop game review
cd /d "%~dp0.."
node --import tsx postgame/cli.ts --open %*
if errorlevel 1 pause
