@echo off
setlocal
for /f "tokens=2 delims=:" %%p in ('chcp') do set "oldcp=%%p"
chcp 65001 >nul
call "%~dp0启动日语课堂.cmd" --english %*
set "result=%errorlevel%"
if defined oldcp chcp %oldcp% >nul
exit /b %result%
