@echo off
setlocal
rem Tai ban sao luu moi nhat tu may chu ve thu muc sao-luu-may-chu ben canh file nay.
rem File da ma hoa. Muon mo can file .env cua may chu, hay cat file do o noi khac.
cd /d "%~dp0"
if not exist sao-luu-may-chu mkdir sao-luu-may-chu
set "HOST="
set /p "HOST=Dia chi IP hoac ten mien cua may chu: "
if not defined HOST goto :end
set "SSHUSER=ubuntu"
set /p "SSHUSER=Tai khoan tren may chu [ubuntu]: "
echo Keo file khoa .pem tha vao cua so nay roi nhan Enter. Dang nhap bang mat khau thi de trong.
set "KEY="
set /p "KEY=File khoa: "
set "OPT="
if defined KEY set "KEY=%KEY:"=%"
if defined KEY set OPT=-i "%KEY%"
set "LIST=%TEMP%\wifi-sao-luu.txt"
ssh %OPT% "%SSHUSER%@%HOST%" "ls -1 wifi-marketing/sao-luu | grep dump.enc$ | sort | tail -n 1" > "%LIST%"
set "NAME="
set /p "NAME=" < "%LIST%"
del "%LIST%"
if not defined NAME (
  echo Khong tim thay ban sao luu nao tren may chu.
  goto :end
)
ssh %OPT% "%SSHUSER%@%HOST%" "sudo cat wifi-marketing/sao-luu/%NAME%" > "sao-luu-may-chu\%NAME%.tmp"
if errorlevel 1 (
  if exist "sao-luu-may-chu\%NAME%.tmp" del "sao-luu-may-chu\%NAME%.tmp"
  echo Tai KHONG thanh cong. Xem loi o tren.
  goto :end
)
move /y "sao-luu-may-chu\%NAME%.tmp" "sao-luu-may-chu\%NAME%" >nul
echo Da tai: sao-luu-may-chu\%NAME%
:end
pause
