@echo off
call "%~dp0speech\classroom.cmd" start %*
exit /b %errorlevel%
