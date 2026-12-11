@echo off
rem One-click deploy: labs-portal -> CloudBase hosting /labs-portal/
rem Pass -DryRun or -Backup through to the PowerShell script.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy.ps1" %*
pause
