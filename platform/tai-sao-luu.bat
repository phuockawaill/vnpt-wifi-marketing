@echo off
rem Tai ban sao luu moi nhat tu may chu ve thu muc sao-luu-may-chu ben canh file nay, va hen gio tai moi ngay.
rem File tai ve da ma hoa. Muon mo can file .env cua may chu, hay cat file do o noi khac.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tai-sao-luu.ps1"
pause
