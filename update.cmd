@echo off
REM Bergbarn menu: double-click to check the menu and update the website.
chcp 65001 >nul
cd /d "%~dp0"
echo === Bergbarn: checking menu.json ===
node tools\check-menu.mjs
if errorlevel 1 (
  echo.
  echo [X] The menu has errors. Fix them and run again. The website was NOT updated.
  pause
  exit /b 1
)
git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -q -m "Update menu"
  if errorlevel 1 goto fail
)
echo === Uploading ===
git pull --rebase --autostash -q
if errorlevel 1 goto fail
git push -q
if errorlevel 1 goto fail
echo.
echo [OK] Uploaded. The website updates in about 1 minute. The QR code stays the same.
pause
exit /b 0

:fail
echo.
echo [X] Upload failed. Check the internet connection, then run again.
pause
exit /b 1
