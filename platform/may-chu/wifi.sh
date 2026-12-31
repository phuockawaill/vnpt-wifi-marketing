#!/usr/bin/env bash
# Cài và vận hành WiFi Marketing trên máy chủ Ubuntu hoặc Debian. Xem may-chu/HUONG-DAN.md.
set -euo pipefail
# Máy chủ AWS đăng nhập bằng tài khoản ubuntu, còn Docker và file khóa cần quyền root.
[ "$(id -u)" = 0 ] || exec sudo bash "$(readlink -f "$0")" "$@"
CALLER=$PWD
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
cd "$(dirname "$(readlink -f "$0")")/.."
ROOT=$PWD

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\nLỖI: %s\n' "$*" >&2; exit 1; }
dc() { docker compose -f docker-compose.may-chu.yml "$@"; }
need_env() { [ -f .env ] || die 'Chưa cài đặt. Chạy: bash may-chu/wifi.sh cai-dat'; }
get() { sed -n "s/^$1='\{0,1\}\([^']*\)'\{0,1\}$/\1/p" .env | head -1; }

ask() { # tên-biến câu-hỏi [mặc-định]
  local v
  read -rp "$2${3:+ [$3]}: " v || true
  printf -v "$1" '%s' "${v:-${3:-}}"
}

urlencode() {
  local LC_ALL=C s=$1 i c out=
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    case $c in
      [a-zA-Z0-9._~-]) out+=$c ;;
      *) printf -v c '%%%02X' "$(($(printf '%d' "'$c") & 255))"; out+=$c ;;
    esac
  done
  printf '%s' "$out"
}

wait_healthy() {
  local i
  for ((i = 0; i < 40; i++)); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q app)" 2> /dev/null)" = healthy ] && return 0
    sleep 3
  done
  return 1
}

temp_domain() { # tên miền tạm theo địa chỉ IP công khai, dạng 1-2-3-4.sslip.io
  local ip
  ip=$(curl -fsS -m 10 https://checkip.amazonaws.com 2> /dev/null) || return 0
  [[ $ip =~ ^[0-9]+(\.[0-9]+){3}$ ]] && echo "${ip//./-}.sslip.io"
  return 0
}

# Máy 2 GB RAM chạy đủ, nhưng lúc dựng phần mềm cần thêm bộ nhớ, nên tạo swap 2 GB.
ensure_swap() {
  [ "$(awk '/^MemTotal/ {print $2}' /proc/meminfo)" -lt 3500000 ] && [ "$(wc -l < /proc/swaps)" -le 1 ] || return 0
  [ ! -e /swap-wifi ] || return 0
  say 'Tạo bộ nhớ đệm (swap) 2 GB'
  if fallocate -l 2G /swap-wifi && chmod 600 /swap-wifi && mkswap /swap-wifi > /dev/null && swapon /swap-wifi; then
    echo '/swap-wifi none swap sw 0 0' >> /etc/fstab
  else
    rm -f /swap-wifi
    echo 'Không tạo được swap, vẫn cài tiếp.'
  fi
}

install_docker() {
  # Máy vừa tạo còn đang tự cài đặt ban đầu và giữ khóa của apt.
  if command -v cloud-init > /dev/null; then cloud-init status --wait > /dev/null 2>&1 || true; fi
  if command -v docker > /dev/null && docker compose version > /dev/null 2>&1; then
    command -v unzip > /dev/null && command -v rsync > /dev/null || { apt-get update -q && apt-get install -yq unzip rsync; }
    return
  fi
  say 'Cài Docker từ kho chính thức'
  # shellcheck source=/dev/null
  . /etc/os-release
  case $ID in ubuntu | debian) ;; *) die "Chỉ hỗ trợ Ubuntu và Debian, máy này là $ID" ;; esac
  apt-get update -q
  apt-get install -yq ca-certificates curl openssl unzip rsync
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

make_env() {
  local domain admin alert host='' port='' user='' pass='' from='' smtp='' password
  say 'Khai báo (bấm Enter để nhận giá trị trong ngoặc)'
  echo 'Chưa có tên miền thì bấm Enter để dùng địa chỉ tạm theo IP, đổi sau trong file .env.'
  ask domain 'Tên miền, ví dụ wifi.donvi.vn' "$(temp_domain)"
  [[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || die 'Tên miền chỉ gồm chữ thường, số, dấu gạch ngang và dấu chấm, không có https://'
  ask admin 'Email của quản trị viên'
  [[ $admin =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die 'Email chưa đúng'
  ask alert 'Email nhận cảnh báo' "$admin"
  echo 'Tài khoản gửi thư (SMTP). Chưa có thì bấm Enter ở câu sau, bổ sung lúc khác trong file .env.'
  ask host 'Máy chủ SMTP'
  if [ -n "$host" ]; then
    ask port 'Cổng' 465
    ask user 'Tên đăng nhập SMTP'
    read -rsp 'Mật khẩu SMTP (không hiện khi gõ): ' pass
    echo
    ask from 'Địa chỉ người gửi' "$user"
    smtp="$([ "$port" = 465 ] && echo smtps || echo smtp)://$(urlencode "$user"):$(urlencode "$pass")@$host:$port"
  fi
  [[ "$admin$alert$host$port$from" != *[\'\"]* ]] || die 'Không dùng dấu nháy trong câu trả lời'
  password="Wifi-$(openssl rand -hex 6)-1"
  (
    umask 077
    cat > .env << EOF
# Chứa mọi khóa bí mật. Cất một bản ở nơi an toàn ngoài máy chủ này: mất file này thì không mở được bản sao lưu.
DOMAIN='$domain'
MASTER_KEY='$(openssl rand -base64 32)'
APP_DB_PASSWORD='$(openssl rand -hex 24)'
DB_ADMIN_PASSWORD='$(openssl rand -hex 24)'
BACKUP_PASSWORD='$(openssl rand -hex 24)'
INITIAL_ADMIN_EMAIL='$admin'
INITIAL_ADMIN_PASSWORD='$password'
SMTP_URL='$smtp'
MAIL_FROM='WiFi Marketing <${from:-no-reply@$domain}>'
ALERT_EMAILS='$alert'
ZALO_BOT_TOKEN=''
ZALO_CHAT_IDS=''
EOF
  )
}

check_public() {
  local domain i
  domain=$(get DOMAIN)
  for ((i = 0; i < 20; i++)); do
    if curl -fsS -m 10 -o /dev/null "https://$domain/healthz" 2> /dev/null; then echo "https://$domain đã chạy."; return; fi
    sleep 6
  done
  cat << EOF
Chưa mở được https://$domain từ máy chủ này. Phần mềm vẫn đang chạy, hãy kiểm tra:
  1. Tên miền $domain đã trỏ về địa chỉ IP của máy chủ này chưa.
  2. Cổng 80 và 443 đã mở trong tường lửa của nhà cung cấp chưa.
Sửa xong, chứng chỉ HTTPS được xin lại tự động. Xem lỗi: docker logs wifi-may-chu-caddy-1
EOF
}

cmd_cai_dat() {
  install_docker
  ensure_swap
  local fresh=
  if [ -f .env ]; then say 'Dùng lại file .env đã có'; else make_env; fresh=1; fi
  mkdir -p sao-luu
  say 'Dựng và chạy phần mềm (lần đầu mất vài phút)'
  dc build
  dc up -d
  wait_healthy || die 'Ứng dụng chưa chạy được. Xem lỗi: docker logs wifi-may-chu-app-1'
  check_public
  if [ -n "$fresh" ]; then
    say 'Tài khoản quản trị'
    echo "  Địa chỉ:       https://$(get DOMAIN)/admin/"
    echo "  Tên đăng nhập: admin"
    echo "  Mật khẩu:      $(get INITIAL_ADMIN_PASSWORD)"
    echo 'Đổi mật khẩu và bật đăng nhập hai lớp ngay sau khi vào.'
    echo "Tải file $ROOT/.env về cất ở nơi an toàn."
  fi
}

# Chỉ cho một lần cập nhật chạy tại một thời điểm.
lock() { exec 9> /run/wifi-cap-nhat.lock; flock -n 9; }

copy_src() { rsync -a --delete --exclude=/.env --exclude=/sao-luu/ "$@"; }

# Mọi bước đều tự kiểm lỗi, vì hàm này còn được gọi trong "if", nơi set -e không có tác dụng.
apply_src() { # [thư-mục-mã-nguồn-mới]
  local old
  say 'Sao lưu trước khi cập nhật'
  dc exec -T sao-luu bash /may-chu/sao-luu.sh ngay < /dev/null || die 'Chưa sao lưu được nên không cập nhật.'
  docker tag wifi-marketing-app wifi-marketing-app:truoc || die 'Không giữ được bản đang chạy nên không cập nhật.'
  old=$(mktemp -d)
  copy_src "$ROOT/" "$old/" || die 'Không giữ được mã đang chạy nên không cập nhật.'
  say 'Dựng bản mới (bản cũ vẫn đang phục vụ khách)'
  # Caddy và sao-luu đọc file trong thư mục may-chu, nội dung đổi thì phải khởi động lại mới nhận.
  if { [ -z "${1:-}" ] || copy_src "$1/" "$ROOT/"; } && dc build && dc up -d && dc restart caddy sao-luu && wait_healthy; then
    rm -rf "${old:?}"
    docker image prune -f > /dev/null || true
    docker builder prune -f --filter until=168h > /dev/null || true
    say 'Đã cập nhật xong.'
    return 0
  fi
  say 'Bản mới không chạy được, đang quay về bản cũ'
  copy_src "$old/" "$ROOT/" && rm -rf "${old:?}"
  docker tag wifi-marketing-app:truoc wifi-marketing-app
  dc up -d --no-build
  dc restart caddy sao-luu
  wait_healthy || die 'Bản mới không chạy được, và bản cũ cũng chưa chạy lại được. Xem lỗi: docker logs wifi-may-chu-app-1'
  die 'Bản mới không chạy được nên đã quay về bản cũ. Bản sao lưu trước khi cập nhật nằm trong thư mục sao-luu.'
}

cmd_cap_nhat() {
  need_env
  lock || die 'Đang có một lần cập nhật khác chạy, đợi vài phút rồi thử lại.'
  local zip=${1:-} tmp src
  [ -n "$zip" ] || { apply_src; return; }
  [[ $zip = /* ]] || zip="$CALLER/$zip"
  [ -f "$zip" ] || die "Không có file $zip"
  tmp=$(mktemp -d)
  unzip -q "$zip" -d "$tmp"
  src=$(find "$tmp" -maxdepth 3 -name docker-compose.may-chu.yml -printf '%h\n' | head -1)
  [ -n "$src" ] || die 'File nén không phải mã nguồn WiFi Marketing'
  apply_src "$src"
  rm -rf "${tmp:?}"
}

# --- Tự cập nhật: máy chủ tự hỏi GitHub, nên không cần mở thêm cổng và GitHub không giữ khóa nào của máy chủ. ---
REPO=phuockawaill/vnpt-wifi-marketing
TIMER=/etc/systemd/system/wifi-tu-cap-nhat
AUTO=sao-luu/cap-nhat.json    # kết quả lần cập nhật gần nhất, tiến trình cảnh báo đọc file này
SEEN=sao-luu/github-da-xem    # mã commit đã xử lý; giờ sửa file là lần hỏi GitHub gần nhất

auto_status() { # true|false mã-commit ghi-chú
  printf '{"ok":%s,"at":"%s","commit":"%s","note":"%s"}\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$2" "$3" > "$AUTO.tmp"
  chmod 644 "$AUTO.tmp"
  mv "$AUTO.tmp" "$AUTO"
  echo "$2" > "$SEEN"
  chmod 644 "$SEEN"
  echo "$3"
}

auto_run() {
  need_env
  lock || { echo 'Đang có một lần cập nhật khác chạy.'; return 0; }
  local sha tmp src
  sha=$(curl -fsS -m 30 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/main") || die 'Chưa hỏi được GitHub, lần sau thử lại.'
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || die 'GitHub trả lời không đúng dạng, lần sau thử lại.'
  if [ "$sha" = "$(cat "$SEEN" 2> /dev/null)" ]; then touch "$SEEN"; return 0; fi
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  curl -fsSL -m 300 "https://codeload.github.com/$REPO/tar.gz/$sha" -o "$tmp/ma.tgz" || die 'Chưa tải được mã từ GitHub, lần sau thử lại.'
  mkdir "$tmp/ma"
  tar xzf "$tmp/ma.tgz" -C "$tmp/ma" --strip-components=1 || die 'File tải về bị hỏng, lần sau thử lại.'
  src=$tmp/ma/platform
  # Bản cũ hơn phần tự cập nhật mà đưa lên thì vừa lùi phiên bản, vừa mất luôn phần này.
  if ! grep -q 'tu-cap-nhat)' "$src/may-chu/wifi.sh" 2> /dev/null; then
    auto_status true "$sha" 'Nhánh main trên GitHub cũ hơn bản trên máy chủ, giữ nguyên bản đang chạy.'
  elif [ -z "$(copy_src -cni --no-times --no-perms --no-owner --no-group --omit-dir-times "$src/" "$ROOT/")" ]; then
    auto_status true "$sha" 'Máy chủ đang chạy đúng bản trên GitHub.'
  elif (trap - EXIT; apply_src "$src"); then
    auto_status true "$sha" 'Đã lên bản mới từ GitHub.'
  else
    auto_status false "$sha" 'Bản mới trên GitHub không lên được, máy chủ giữ bản cũ'
    return 1
  fi
}

cmd_tu_cap_nhat() {
  need_env
  case "${1:-}" in
    bat)
      cat > "$TIMER.service" << EOF
[Unit]
Description=WiFi Marketing tu cap nhat tu GitHub
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/usr/bin/env bash "$ROOT/may-chu/wifi.sh" tu-cap-nhat chay
EOF
      cat > "$TIMER.timer" << 'EOF'
[Unit]
Description=Hoi GitHub 5 phut mot lan
[Timer]
OnBootSec=3min
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
EOF
      systemctl daemon-reload
      systemctl enable --now wifi-tu-cap-nhat.timer
      # Chạy ngay một lần; nếu bộ hẹn giờ vừa tự chạy thì lệnh này đợi lần đó xong.
      systemctl start wifi-tu-cap-nhat.service || die 'Đã bật nhưng lần chạy đầu bị lỗi. Xem: journalctl -u wifi-tu-cap-nhat -n 50'
      say 'Đã bật tự cập nhật. Gộp vào nhánh main trên GitHub thì máy chủ tự lên bản mới trong khoảng 10 phút.' ;;
    tat)
      systemctl disable --now wifi-tu-cap-nhat.timer
      rm -f "$TIMER.service" "$TIMER.timer" "$AUTO" "$SEEN"
      systemctl daemon-reload
      echo 'Đã tắt tự cập nhật.' ;;
    chay) auto_run ;;
    ngay) rm -f "$SEEN"; auto_run ;;
    *) die 'Dùng: tu-cap-nhat bat | tat | ngay' ;;
  esac
}

cmd_khoa_tai() { # [moi]
  need_env
  if [ "${1:-}" = moi ] || [ -z "$(get KHOA_TAI_SAO_LUU)" ]; then
    sed -i '/^KHOA_TAI_SAO_LUU=/d' .env
    echo "KHOA_TAI_SAO_LUU='$(openssl rand -hex 24)'" >> .env
    dc up -d caddy
  fi
  say 'Khóa tải bản sao lưu, dán vào tai-sao-luu.bat trên máy tính của bạn'
  echo "  Tên miền: $(get DOMAIN)"
  echo "  Khóa tải: $(get KHOA_TAI_SAO_LUU)"
  echo 'Khóa này chỉ tải được file sao lưu đã mã hóa, không mở được nội dung. Đổi khóa: khoa-tai moi'
}

cmd_khoi_phuc() {
  need_env
  local file=${1:-} answer
  if [ -z "$file" ]; then
    find sao-luu -name '*.dump.enc' -printf '%f\n' | sort
    die 'Chọn một file: bash may-chu/wifi.sh khoi-phuc TEN-FILE'
  fi
  echo "Dữ liệu đang chạy sẽ được thay bằng $file. Khách và số liệu phát sinh sau bản này sẽ không còn hiện."
  read -rp 'Gõ KHOI PHUC để tiếp tục: ' answer || true
  [ "$answer" = 'KHOI PHUC' ] || die 'Đã dừng, chưa thay đổi gì.'
  dc stop app
  dc exec -T sao-luu bash /may-chu/sao-luu.sh khoi-phuc "$file" || { dc start app; exit 1; }
  dc start app
  wait_healthy || die 'Ứng dụng chưa chạy lại được. Xem lỗi: docker logs wifi-may-chu-app-1'
  echo 'Phần mềm đã chạy lại.'
}

cmd_chuyen_render() {
  need_env
  local answer old
  echo 'Lệnh này chép toàn bộ dữ liệu từ Render sang máy chủ này. Dữ liệu bên Render không bị thay đổi.'
  echo 'Dữ liệu đang có trên máy chủ này sẽ được thay bằng dữ liệu của Render.'
  echo 'Khi dán hai mục dưới đây, màn hình không hiện gì.'
  SRC_URL='' MASTER_KEY=''
  for _ in 1 2 3 4 5; do
    read -rsp 'External Database URL (Render, mục CSDL, nút Connect, External): ' SRC_URL || break
    echo
    if [[ $SRC_URL =~ ^postgres(ql)?://[^[:space:]]+$ ]]; then
      export SRC_URL
      # shellcheck disable=SC2016
      if dc exec -T -e SRC_URL sao-luu sh -c 'PGCONNECT_TIMEOUT=20 PGSSLMODE=require psql -qAtX -c "SELECT 1" "$SRC_URL"' < /dev/null > /dev/null 2>&1; then
        echo 'Đã kết nối được cơ sở dữ liệu trên Render.'
        break
      fi
      echo "Không kết nối được bằng địa chỉ này (${#SRC_URL} ký tự), có thể bị thừa hoặc thiếu chữ. Dán lại."
    else
      echo "Chưa đúng: đã nhận ${#SRC_URL} ký tự, địa chỉ phải bắt đầu bằng postgresql://. Dán lại."
    fi
    SRC_URL=''
  done
  [ -n "$SRC_URL" ] || die 'Chưa có địa chỉ cơ sở dữ liệu.'
  for _ in 1 2 3 4 5; do
    read -rsp 'MASTER_KEY (Render, dịch vụ wifi-marketing-moi, mục Environment): ' MASTER_KEY || break
    echo
    MASTER_KEY=${MASTER_KEY#MASTER_KEY=}
    [[ $MASTER_KEY =~ ^[A-Za-z0-9+/]{43}$ ]] && MASTER_KEY="$MASTER_KEY="
    [[ $MASTER_KEY =~ ^[A-Za-z0-9+/]{43}=$ ]] && break
    echo "Chưa đúng: đã nhận ${#MASTER_KEY} ký tự, khóa phải dài 44 ký tự và kết thúc bằng dấu =. Dán lại."
    MASTER_KEY=''
  done
  [ -n "$MASTER_KEY" ] || die 'Chưa có MASTER_KEY.'
  export SRC_URL MASTER_KEY
  say 'Tải dữ liệu từ Render'
  dc exec -T -e SRC_URL sao-luu bash /may-chu/sao-luu.sh nap-render < /dev/null || die 'Chưa chép được. Dữ liệu trên máy chủ này vẫn giữ nguyên.'
  say 'Thử mở dữ liệu bằng MASTER_KEY'
  DATABASE_URL="postgresql://wifi:$(get APP_DB_PASSWORD)@db:5432/wifi_dang_khoi_phuc"
  export DATABASE_URL
  dc run --rm --no-deps -T -e DATABASE_URL -e MASTER_KEY app node dist/check-key.js < /dev/null ||
    die 'MASTER_KEY không khớp với dữ liệu. Dữ liệu trên máy chủ này vẫn giữ nguyên.'
  read -rp 'Gõ CHUYEN để dùng dữ liệu này: ' answer || true
  [ "$answer" = CHUYEN ] || die 'Đã dừng, chưa thay đổi gì.'
  dc stop app
  dc exec -T sao-luu bash /may-chu/sao-luu.sh doi < /dev/null || { dc start app; exit 1; }
  # Giữ khóa trước đó: các bản sao lưu làm trước lúc chuyển chỉ mở được bằng khóa ấy.
  old=$(get MASTER_KEY)
  if [ "$old" != "$MASTER_KEY" ]; then
    sed -i "s|^MASTER_KEY=.*|# Khóa dùng trước $(date +%Y-%m-%d-%H%M), cho các bản sao lưu cũ hơn: $old\nMASTER_KEY='$MASTER_KEY'|" .env
  fi
  unset DATABASE_URL MASTER_KEY SRC_URL
  dc up -d
  wait_healthy || die 'Ứng dụng chưa chạy lại được. Xem lỗi: docker logs wifi-may-chu-app-1'
  dc exec -T sao-luu bash /may-chu/sao-luu.sh ngay || true
  say 'Đã chuyển xong. Đăng nhập bằng tài khoản và mật khẩu đang dùng trên Render.'
  echo "File $ROOT/.env đã đổi, hãy tải lại về cất ở nơi an toàn."
}

cmd_trang_thai() {
  need_env
  dc ps --format 'table {{.Service}}\t{{.Status}}'
  say 'Sao lưu gần nhất'
  cat sao-luu/trang-thai.json 2> /dev/null || echo 'Chưa có'
  say 'Tự cập nhật từ GitHub'
  if [ -f "$SEEN" ]; then
    cat "$AUTO"
    echo "Hỏi GitHub gần nhất: $(date -d "@$(stat -c %Y "$SEEN")" '+%H:%M %d/%m/%Y %Z')"
  else
    echo 'Đang tắt'
  fi
  say 'Ổ đĩa'
  df -h "$ROOT" | awk 'NR==2 {print "Còn trống " $4 " trên " $2}'
}

main() {
  case "${1:-}" in
    cai-dat) cmd_cai_dat ;;
    cap-nhat) cmd_cap_nhat "${2:-}" ;;
    tu-cap-nhat) cmd_tu_cap_nhat "${2:-}" ;;
    trang-thai) cmd_trang_thai ;;
    sao-luu) need_env; dc exec -T sao-luu bash /may-chu/sao-luu.sh ngay ;;
    chuyen-render) cmd_chuyen_render ;;
    khoa-tai) cmd_khoa_tai "${2:-}" ;;
    khoi-phuc) cmd_khoi_phuc "${2:-}" ;;
    ap-dung)
      need_env
      dc up -d
      wait_healthy || die 'Ứng dụng chưa chạy được. Xem lỗi: docker logs wifi-may-chu-app-1'
      echo 'Đã áp dụng file .env.' ;;
    thu-canh-bao) need_env; dc run --rm --no-deps -T canh-bao node dist/monitor.js thu ;;
    zalo) need_env; dc run --rm --no-deps -T canh-bao node dist/monitor.js zalo ;;
    *)
      cat << 'EOF'
Cách dùng: bash may-chu/wifi.sh LỆNH
  cai-dat             cài lần đầu
  cap-nhat [FILE.zip] sao lưu rồi lên bản mới, tự quay về bản cũ nếu lỗi
  tu-cap-nhat bat     tự lên bản mới khi nhánh main trên GitHub thay đổi (tat: tắt, ngay: làm ngay)
  trang-thai          xem phần mềm, sao lưu, ổ đĩa
  sao-luu             sao lưu ngay
  chuyen-render       chép dữ liệu từ bản đang chạy trên Render sang
  khoa-tai            hiện khóa để máy tính của bạn tự tải bản sao lưu mỗi ngày (moi: đổi khóa)
  khoi-phuc FILE      lấy lại dữ liệu từ một bản sao lưu
  ap-dung             áp dụng thay đổi trong file .env
  zalo                lấy mã người nhận cảnh báo trên Zalo
  thu-canh-bao        gửi thử một cảnh báo
EOF
      exit 2 ;;
  esac
}

# Lệnh cập nhật ghi đè chính file này, nên phải đọc hết trước khi chạy.
main "$@"; exit
