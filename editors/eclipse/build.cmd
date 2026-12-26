@echo off
setlocal
cd /d "%~dp0"
if defined JAVA_HOME (
  "%JAVA_HOME%\bin\java.exe" Build.java %*
) else (
  java Build.java %*
)
exit /b %ERRORLEVEL%
