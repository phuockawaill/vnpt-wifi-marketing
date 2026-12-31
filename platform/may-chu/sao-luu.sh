#!/usr/bin/env bash
# Chạy trong container "sao-luu".
#   sao-luu lich            mỗi đêm lúc 2 giờ (giờ Việt Nam) sao lưu một lần
#   sao-luu ngay            sao lưu ngay
#   sao-luu khoi-phuc FILE  thay dữ liệu đang chạy bằng một bản sao lưu
#   sao-luu nap-render      chép dữ liệu ở SRC_URL vào chỗ riêng, chưa đụng tới dữ liệu đang chạy
#   sao-luu doi             đưa dữ liệu vừa chép vào chạy
set -euo pipefail
umask 077
export TZ=Asia/Ho_Chi_Minh PGHOST=db PGUSER=postgres PGDATABASE=postgres
KEEP=30
PARTIAL=/sao-luu/dang-ghi.tmp
TRIAL=wifi_thu_khoi_phuc
OLD=wifi_truoc_khoi_phuc
NEW=wifi_dang_khoi_phuc

status() { # true|false ghi-chú
  printf '{"ok":%s,"at":"%s","note":"%s"}\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$2" > /sao-luu/trang-thai.tmp
  chmod 644 /sao-luu/trang-thai.tmp
  mv /sao-luu/trang-thai.tmp /sao-luu/trang-thai.json
}

fail() {
  rm -f /sao-luu/dang-ghi.tmp
  status false "$1"
  echo "KHÔNG THÀNH CÔNG: $1" >&2
}

decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD -in "$1"; }

sql() { psql -qAtX -v ON_ERROR_STOP=1 "$@"; }

drop() { sql -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" 2> /dev/null; }

# Khôi phục bằng quyền của tài khoản "wifi", để ứng dụng làm chủ các bảng như lúc cài đặt.
load_plain() { # cơ-sở-dữ-liệu, đọc bản xuất từ đầu vào chuẩn
  drop "$1" &&
    sql -c "CREATE DATABASE $1 OWNER wifi" &&
    pg_restore --no-owner --no-privileges --role=wifi --exit-on-error -d "$1"
}

load() { # file cơ-sở-dữ-liệu
  decrypt "$1" | load_plain "$2"
}

summary() { # số bảng / số bản cập nhật cấu trúc
  sql -d "$1" -c "SELECT (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') || '/' || (SELECT count(*) FROM schema_migrations)"
}

backup() {
  local size free name old
  size=$(sql -c "SELECT pg_database_size('wifi') / 1024") || { fail 'Không kết nối được cơ sở dữ liệu'; return 1; }
  free=$(df -Pk /sao-luu | awk 'NR==2 {print $4}')
  # Cần chỗ cho file mới và cho cơ sở dữ liệu khôi phục thử.
  [ "$free" -gt $((size * 2 + 204800)) ] || { fail 'Ổ đĩa không đủ chỗ để sao lưu'; return 1; }

  pg_dump -Fc wifi | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSWORD -out "$PARTIAL" ||
    { fail 'Không xuất được dữ liệu'; return 1; }

  # Chỉ coi là có bản sao lưu khi đã khôi phục thử được chính file đó.
  if ! load "$PARTIAL" "$TRIAL" || [ "$(summary "$TRIAL")" != "$(summary wifi)" ]; then
    drop "$TRIAL" || true
    fail 'Bản sao lưu không khôi phục thử được'
    return 1
  fi
  drop "$TRIAL" || true
  name="wifi-$(date +%Y%m%d-%H%M%S).dump.enc"
  mv "$PARTIAL" "/sao-luu/$name" || { fail 'Không ghi được file sao lưu'; return 1; }

  ls -1 /sao-luu | grep -E '^wifi-[0-9]{8}-[0-9]{6}\.dump\.enc$' | sort -r | tail -n +$((KEEP + 1)) |
    while read -r old; do rm -f "/sao-luu/$old"; done
  status true "$name"
  echo "Đã sao lưu và khôi phục thử được: $name ($(du -h "/sao-luu/$name" | cut -f1))"
}

swap() {
  drop "$OLD"
  sql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'wifi'" > /dev/null
  sql -1 -c "ALTER DATABASE wifi RENAME TO $OLD" -c "ALTER DATABASE $NEW RENAME TO wifi"
}

from_render() {
  # Tài khoản CSDL trên Render là tài khoản thường, nên phải bật app.bypass thì mới đọc được dữ liệu của mọi đơn vị.
  trap 'rm -f /tmp/render.dump' EXIT
  PGSSLMODE=require PGOPTIONS='-c app.bypass=on' pg_dump -Fc --no-owner --no-privileges --enable-row-security -f /tmp/render.dump "$SRC_URL" ||
    { echo 'Không đọc được dữ liệu trên Render. Kiểm tra lại External Database URL.' >&2; exit 1; }
  load_plain "$NEW" < /tmp/render.dump || { drop "$NEW" || true; echo 'Không nạp được dữ liệu của Render.' >&2; exit 1; }
  echo "Đã chép $(du -h /tmp/render.dump | cut -f1) dữ liệu."
}

restore() {
  local file
  file="/sao-luu/$(basename "$1")"
  [ -f "$file" ] || { echo "Không có file $file" >&2; exit 1; }
  # Nạp xong vào chỗ riêng rồi mới đổi tên, nên lỗi giữa chừng không đụng tới dữ liệu đang có.
  if ! load "$file" "$NEW"; then
    drop "$NEW" || true
    echo 'Không đọc được bản sao lưu. Dữ liệu đang có vẫn giữ nguyên.' >&2
    exit 1
  fi
  swap
  echo "Đã khôi phục $(basename "$file"). Dữ liệu trước đó còn trong cơ sở dữ liệu $OLD."
}

schedule() {
  local last age
  trap 'exit 0' TERM INT
  while :; do
    last=$(date -r /sao-luu/trang-thai.json +%s 2> /dev/null || echo 0)
    age=$(($(date +%s) - last))
    # Lần đầu, hoặc máy chủ đã tắt qua giờ sao lưu, thì chạy luôn.
    if [ "$age" -gt 93600 ] || { [ "$(date +%H)" = 02 ] && [ "$age" -gt 7200 ]; }; then
      # Lúc mới cài, ứng dụng chưa tạo bảng xong thì đợi vòng sau.
      if [ "$last" != 0 ] || summary wifi > /dev/null 2>&1; then backup || true; fi
    fi
    sleep 60 &
    wait $!
  done
}

case "${1:-}" in
  ngay) backup ;;
  khoi-phuc) restore "$2" ;;
  nap-render) from_render ;;
  doi) swap ;;
  lich) schedule ;;
  *) echo 'Dùng: sao-luu lich | ngay | khoi-phuc FILE | nap-render | doi' >&2; exit 2 ;;
esac
