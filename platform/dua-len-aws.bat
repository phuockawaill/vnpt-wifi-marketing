@echo off
setlocal
rem Dua WiFi Marketing len may chu Ubuntu tren AWS. Dat file nay canh ma-nguon-gd1.zip roi bam dup.
chcp 65001 >nul
cd /d "%~dp0"
if not exist ma-nguon-gd1.zip (
  echo Khong thay ma-nguon-gd1.zip canh file nay.
  goto :end
)
set "HOST="
set /p "HOST=Dia chi IP cua may chu: "
if not defined HOST goto :end
echo Keo file khoa .pem tha vao cua so nay roi nhan Enter.
set "KEY="
set /p "KEY=File khoa: "
if not defined KEY goto :end
set "KEY=%KEY:"=%"
if not exist "%KEY%" (
  echo Khong thay file khoa.
  goto :end
)
rem ssh tu choi file khoa ma nguoi khac tren may cung doc duoc.
icacls "%KEY%" /inheritance:r /grant:r "%USERNAME%:R" >nul
echo Dang chep ma nguon. Neu duoc hoi "Are you sure" thi go yes.
scp -i "%KEY%" ma-nguon-gd1.zip "ubuntu@%HOST%:"
if errorlevel 1 (
  echo Chep KHONG thanh cong. Kiem tra dia chi IP, file khoa va cong 22 trong Security Group.
  goto :end
)
ssh -t -o ServerAliveInterval=30 -i "%KEY%" "ubuntu@%HOST%" "cloud-init status --wait >/dev/null 2>&1; sudo apt-get update -q && sudo apt-get install -yq unzip && unzip -qo ma-nguon-gd1.zip && bash wifi-marketing/may-chu/wifi.sh cai-dat"
:end
pause
