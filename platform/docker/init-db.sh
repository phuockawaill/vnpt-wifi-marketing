#!/bin/sh
# Ứng dụng phải dùng tài khoản thường: superuser bỏ qua Row-Level Security nên sẽ bị từ chối khi khởi động.
set -e
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" -U postgres <<'SQL'
CREATE ROLE wifi LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE wifi OWNER wifi;
SQL
