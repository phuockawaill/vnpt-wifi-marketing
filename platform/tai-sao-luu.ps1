# Tai ban sao luu moi nhat tu may chu ve may tinh nay. Bam dup tai-sao-luu.bat de chay.
#   lan dau:  hoi dia chi va khoa tai, cat khoa trong tai khoan Windows, hen gio tai moi ngay luc 9 gio
#   -TuDong   lich moi ngay goi, khong hoi gi
#   -CaiLai   nhap lai dia chi va khoa tai
param([switch]$TuDong, [switch]$CaiLai)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Task = 'WiFi Marketing - tai sao luu'
$Keep = 30
$Dir = Join-Path $PSScriptRoot 'sao-luu-may-chu'
$Log = Join-Path $Dir 'nhat-ky.txt'
# Khoa tai nam ngoai thu muc nay, vi thu muc co the dong bo len OneDrive. Windows ma hoa theo tai khoan dang dung.
$Conf = Join-Path $env:LOCALAPPDATA 'WiFiMarketing\tai-sao-luu.json'
New-Item -ItemType Directory -Force $Dir, (Split-Path $Conf) | Out-Null

function Write-Log($text) {
  $line = '{0:yyyy-MM-dd HH:mm} {1}' -f (Get-Date), $text
  Write-Host $line
  Add-Content -LiteralPath $Log -Value $line -Encoding UTF8
}

function Get-Copies { @(Get-ChildItem -LiteralPath $Dir -File | Where-Object { $_.Name -match '^wifi-\d{8}-\d{6}\.dump\.enc$' } | Sort-Object Name -Descending) }

function Get-Backup($server, $secure) {
  $key = (New-Object Net.NetworkCredential('', $secure)).Password
  $web = @{ Headers = @{ 'X-Khoa-Tai' = $key }; UseBasicParsing = $true; MaximumRedirection = 0 }
  $status = Invoke-RestMethod "https://$server/tai-sao-luu/trang-thai.json" @web -TimeoutSec 60
  $name = [string]$status.note
  if (-not $status.ok -or $name -notmatch '^wifi-\d{8}-\d{6}\.dump\.enc$') { throw "May chu bao lan sao luu gan nhat bi loi: $name" }
  $file = Join-Path $Dir $name
  if (Test-Path -LiteralPath $file) { Write-Log "Da co san ban moi nhat: $name"; return }
  $tmp = "$file.tmp"
  try {
    $res = Invoke-WebRequest "https://$server/tai-sao-luu/$name" @web -TimeoutSec 1800 -OutFile $tmp -PassThru
    $size = (Get-Item -LiteralPath $tmp).Length
    $want = [int64](@($res.Headers['Content-Length'])[0])
    $stream = [IO.File]::OpenRead($tmp)
    try { $head = New-Object byte[] 8; [void]$stream.Read($head, 0, 8) } finally { $stream.Dispose() }
    # File ma hoa cua openssl luon bat dau bang chu nay.
    if ($size -ne $want -or [Text.Encoding]::ASCII.GetString($head) -ne 'Salted__') { throw 'File tai ve khong day du' }
    Move-Item -LiteralPath $tmp -Destination $file
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp }
  }
  Write-Log ('Da tai {0} ({1:N1} MB)' -f $name, ($size / 1MB))
  Get-Copies | Select-Object -Skip $Keep | Remove-Item
}

function Add-Schedule {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" -TuDong"
  # May tat luc 9 gio thi chay ngay khi mo lai.
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable
  Register-ScheduledTask -TaskName $Task -Action $action -Trigger (New-ScheduledTaskTrigger -Daily -At '09:00') -Settings $settings -Force | Out-Null
  Write-Host 'Da hen gio: moi ngay luc 9 gio tu tai ban moi nhat.'
}

try {
  if ($CaiLai -or -not (Test-Path -LiteralPath $Conf)) {
    if ($TuDong) { throw 'Chua cai dat. Bam dup tai-sao-luu.bat' }
    $server = (Read-Host 'Ten mien cua may chu, vi du 1-2-3-4.sslip.io').Trim() -replace '^https?://', '' -replace '/.*$', ''
    $secure = Read-Host 'Khoa tai (khong hien khi dan)' -AsSecureString
    Get-Backup $server $secure
    @{ server = $server; key = (ConvertFrom-SecureString $secure) } | ConvertTo-Json | Set-Content -LiteralPath $Conf -Encoding UTF8
    Add-Schedule
  } else {
    $c = Get-Content -LiteralPath $Conf -Raw | ConvertFrom-Json
    Get-Backup $c.server (ConvertTo-SecureString $c.key)
  }
} catch {
  Write-Log "KHONG tai duoc: $($_.Exception.Message)"
  $last = Get-Copies | Select-Object -First 1
  # Mat mang mot hom thi thoi; qua 3 ngay khong co ban moi thi hien thong bao.
  if ($TuDong -and (-not $last -or $last.LastWriteTime -lt (Get-Date).AddDays(-3))) {
    [void](New-Object -ComObject WScript.Shell).Popup("Hon 3 ngay chua tai duoc ban sao luu WiFi Marketing. Xem $Log", 0, 'WiFi Marketing', 48)
  }
  exit 1
}
