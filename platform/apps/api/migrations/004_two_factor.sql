-- Đăng nhập hai lớp, tùy chọn theo từng tài khoản. Khóa được mã hóa; mã dự phòng chỉ lưu bản băm.
ALTER TABLE users
  ADD COLUMN totp_enc bytea,
  ADD COLUMN totp_on boolean NOT NULL DEFAULT false,
  -- Khung 30 giây của mã dùng gần nhất, để một mã không dùng được hai lần.
  ADD COLUMN totp_step bigint NOT NULL DEFAULT 0,
  ADD COLUMN recovery_hashes text[] NOT NULL DEFAULT '{}',
  ADD CHECK (NOT totp_on OR totp_enc IS NOT NULL);
