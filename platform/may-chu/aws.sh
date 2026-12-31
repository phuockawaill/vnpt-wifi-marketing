#!/usr/bin/env bash
# Tạo máy chủ trên AWS rồi cài WiFi Marketing. Chạy trong AWS CloudShell, không cần file khóa .pem.
#   aws.sh            tạo máy (nếu chưa có) và cài phần mềm
#   aws.sh mat-khau   xem mật khẩu admin lúc mới cài
#   aws.sh LỆNH ...   chạy một lệnh của wifi.sh trên máy đó, ví dụ: aws.sh trang-thai
# Chạy lại nhiều lần được: máy, tường lửa và địa chỉ IP đã có thì dùng lại.
set -euo pipefail
export AWS_DEFAULT_REGION=${KHU_VUC:-${AWS_REGION:-ap-southeast-1}} AWS_PAGER=''
TYPE=${LOAI_MAY:-t3.small}
REF=${NHANH:-main}
NAME=wifi-marketing
KEY=$HOME/.ssh/$NAME

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\nLỖI: %s\n' "$*" >&2; exit 1; }
q() { local out; out=$(aws "$@" --output text) || return 1; [ "$out" = None ] || printf '%s' "$out"; }
tag() { printf 'ResourceType=%s,Tags=[{Key=Name,Value=%s}]' "$1" "$NAME"; }

find_machine() {
  q ec2 describe-instances --filters "Name=tag:Name,Values=$NAME" Name=instance-state-name,Values=pending,running,stopping,stopped \
    --query 'Reservations[0].Instances[0].InstanceId'
}

firewall() { # in ra mã tường lửa
  local vpc sg
  vpc=$(q ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId')
  [ -n "$vpc" ] || die 'Tài khoản không có mạng (VPC) mặc định ở vùng này.'
  sg=$(q ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" "Name=vpc-id,Values=$vpc" --query 'SecurityGroups[0].GroupId')
  if [ -z "$sg" ]; then
    sg=$(q ec2 create-security-group --group-name "$NAME" --description 'WiFi Marketing' --vpc-id "$vpc" --query GroupId)
    aws ec2 authorize-security-group-ingress --group-id "$sg" --ip-permissions \
      'IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}]' \
      'IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]' > /dev/null
  fi
  printf '%s' "$sg"
}

create_machine() {
  local answer sg ami free
  free=$(q ec2 describe-instance-types --instance-types "$TYPE" --query 'InstanceTypes[0].FreeTierEligible')
  say "Sẽ tạo máy $TYPE, Ubuntu 24.04, ổ 30 GB, một địa chỉ IP cố định tại $AWS_DEFAULT_REGION"
  if [ "$free" = True ]; then
    echo 'Loại máy này thuộc gói free của tài khoản, tiền được trừ vào tín dụng AWS tặng.'
  else
    echo "CHÚ Ý: $TYPE không thuộc gói free của tài khoản này, AWS sẽ tính tiền thật."
  fi
  read -rp 'Gõ TAO để tiếp tục: ' answer || true
  [ "$answer" = TAO ] || die 'Đã dừng, chưa tạo gì.'
  sg=$(firewall)
  ami=$(q ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --query Parameter.Value)
  ID=$(q ec2 run-instances --image-id "$ami" --instance-type "$TYPE" --security-group-ids "$sg" --associate-public-ip-address \
    --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=30,VolumeType=gp3,Encrypted=true}' \
    --metadata-options HttpTokens=required,HttpPutResponseHopLimit=1 \
    --tag-specifications "$(tag instance)" "$(tag volume)" --query 'Instances[0].InstanceId')
  echo "Đã tạo máy $ID"
}

fixed_ip() { # đặt IP
  local alloc
  alloc=$(q ec2 describe-addresses --filters "Name=tag:Name,Values=$NAME" --query 'Addresses[0].AllocationId')
  [ -n "$alloc" ] || alloc=$(q ec2 allocate-address --domain vpc --tag-specifications "$(tag elastic-ip)" --query AllocationId)
  if [ "$(q ec2 describe-addresses --allocation-ids "$alloc" --query 'Addresses[0].InstanceId')" != "$ID" ]; then
    aws ec2 associate-address --allocation-id "$alloc" --instance-id "$ID" > /dev/null
  fi
  IP=$(q ec2 describe-addresses --allocation-ids "$alloc" --query 'Addresses[0].PublicIp')
}

open_ssh() { # cổng 22 chỉ mở cho CloudShell đang dùng, đổi mỗi lần chạy
  local sg me old
  sg=$(firewall)
  me=$(curl -fsS -m 10 https://checkip.amazonaws.com)/32
  for old in $(q ec2 describe-security-groups --group-ids "$sg" --query 'SecurityGroups[0].IpPermissions[?FromPort==`22`].IpRanges[].CidrIp'); do
    [ "$old" = "$me" ] && return
    aws ec2 revoke-security-group-ingress --group-id "$sg" --protocol tcp --port 22 --cidr "$old" > /dev/null
  done
  aws ec2 authorize-security-group-ingress --group-id "$sg" --protocol tcp --port 22 --cidr "$me" > /dev/null
}

remote() { # chạy lệnh trên máy chủ; khóa tạm chỉ dùng được trong 60 giây
  aws ec2-instance-connect send-ssh-public-key --instance-id "$ID" --instance-os-user ubuntu --ssh-public-key "file://$KEY.pub" > /dev/null
  ssh "${TTY[@]}" -i "$KEY" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KEY.hosts" -o ConnectTimeout=10 -o ServerAliveInterval=30 "ubuntu@$IP" "$@"
}

connect() {
  local i
  mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
  command -v ssh-keygen > /dev/null || sudo dnf install -yq openssh-clients > /dev/null
  [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -f "$KEY"
  open_ssh
  TTY=(-T)
  for ((i = 0; i < 30; i++)); do
    if remote true < /dev/null 2> /dev/null; then return; fi
    sleep 5
  done
  remote true < /dev/null || die "Chưa vào được máy chủ $IP. Đợi vài phút rồi chạy lại."
}

main() {
  aws sts get-caller-identity > /dev/null || die 'Hãy chạy trong AWS CloudShell sau khi đăng nhập.'
  ID=$(find_machine)
  if [ -z "$ID" ]; then
    [ $# = 0 ] || die 'Chưa có máy chủ. Chạy lệnh này không kèm gì phía sau để tạo.'
    create_machine
  fi
  aws ec2 start-instances --instance-ids "$ID" > /dev/null
  aws ec2 wait instance-running --instance-ids "$ID"
  fixed_ip
  say "Máy chủ $ID, địa chỉ IP $IP. Đang kết nối"
  connect
  TTY=(-t)
  if [ "${1:-}" = mat-khau ]; then
    remote "sudo grep ^INITIAL_ADMIN_PASSWORD= wifi-marketing/.env"
    return
  fi
  if [ "${1:-}" = tai-env ]; then
    TTY=(-T)
    (umask 077; remote "sudo cat wifi-marketing/.env" < /dev/null > "$HOME/khoa-wifi-marketing.env")
    grep -q ^BACKUP_PASSWORD= "$HOME/khoa-wifi-marketing.env" || die 'Chưa lấy được file khóa.'
    say 'Đã lấy file khóa khôi phục, chưa hiện ra màn hình'
    echo "1. Bấm Actions, Download file, dán đường dẫn: $HOME/khoa-wifi-marketing.env"
    echo '2. Tải xong thì xóa bản ở đây: rm ~/khoa-wifi-marketing.env'
    return
  fi
  if [ $# -gt 0 ]; then
    remote "bash wifi-marketing/may-chu/wifi.sh $(printf '%q ' "$@")"
    return
  fi
  remote "set -e; if [ ! -d wifi-marketing ]; then rm -rf tai-ve; mkdir tai-ve; curl -fsSL https://codeload.github.com/phuockawaill/vnpt-wifi-marketing/tar.gz/$REF | tar xz -C tai-ve --strip-components=1; mv tai-ve/platform wifi-marketing; rm -rf tai-ve; fi; bash wifi-marketing/may-chu/wifi.sh cai-dat"
}

main "$@"; exit
