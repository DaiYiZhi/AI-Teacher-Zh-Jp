@echo off
call "%~dp0speech\classroom.cmd" start --english %*
exit /b %errorlevel%
