@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "web\server.js" goto portable
if exist "data\japanese-speech\venv\Scripts\python.exe" goto project
where python.exe >nul 2>nul
if not errorlevel 1 (
  python.exe "speech\manage.py" start %*
  goto done
)
where py.exe >nul 2>nul
if not errorlevel 1 (
  py.exe -3 "speech\manage.py" start %*
  goto done
)
echo No project Python was found. Use the Windows x64 portable ZIP.
goto failed
:portable
if not exist "runtime\python\python.exe" (
  echo Missing bundled Python. Extract the complete ZIP before starting.
  goto failed
)
"runtime\python\python.exe" -X utf8 "speech\manage.py" start %*
goto done
:project
"data\japanese-speech\venv\Scripts\python.exe" -X utf8 "speech\manage.py" start %*
:done
if not errorlevel 1 (
  popd
  exit /b 0
)
:failed
popd
pause
exit /b 1
