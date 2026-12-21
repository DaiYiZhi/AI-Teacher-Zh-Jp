@echo off
call "%~dp0speech\classroom.cmd" stop %*
exit /b %errorlevel%
