@echo off
setlocal
rem Sao luu co so du lieu WiFi Marketing vao thu muc sao-luu ben canh file nay.
cd /d "%~dp0"
if not exist sao-luu mkdir sao-luu
docker info >nul 2>&1
if errorlevel 1 (
  echo Hay mo Docker Desktop truoc roi chay lai.
  goto :end
)
echo Dan External Database URL tren Render roi nhan Enter.
echo De trong neu phan mem chay bang Docker tren may nay.
set "URL="
set /p "URL=URL: "
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "NAME=wifi-%%t"
if defined URL (
  docker run --rm -e "PGOPTIONS=-c app.bypass=on" -v "%cd%\sao-luu:/out" postgres:alpine pg_dump --no-owner --no-privileges --enable-row-security -f "/out/%NAME%.tmp" "%URL%"
) else (
  docker exec -e "PGOPTIONS=-c app.bypass=on" wifi-marketing-db-1 pg_dump -U wifi --no-owner --no-privileges --enable-row-security wifi > "sao-luu\%NAME%.tmp"
)
if errorlevel 1 (
  if exist "sao-luu\%NAME%.tmp" del "sao-luu\%NAME%.tmp"
  echo Sao luu KHONG thanh cong. Xem loi o tren.
  goto :end
)
ren "sao-luu\%NAME%.tmp" "%NAME%.sql"
echo Da luu: sao-luu\%NAME%.sql
:end
pause
