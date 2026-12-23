-- Đăng nhập bằng Google, Facebook, Zalo và tin chăm sóc khách.

-- Mã tài khoản ở nhà cung cấp chỉ lưu dạng băm có khóa: đủ để nhận ra khách quay lại, không dùng được ở nơi khác.
CREATE TABLE guest_identities (
  tenant_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google', 'facebook', 'zalo')),
  subject_hash text NOT NULL,
  guest_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider, subject_hash),
  FOREIGN KEY (tenant_id, guest_id) REFERENCES guests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX guest_identities_guest ON guest_identities (guest_id);

-- Khách bấm từ chối nhận tin; được xóa khi khách đánh dấu đồng ý nhận ưu đãi lần nữa.
ALTER TABLE guests ADD COLUMN marketing_off_at timestamptz;

CREATE TABLE care_messages (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'zalo')),
  -- NULL = mọi khách đồng ý nhận ưu đãi. Điều kiện được chép lại để biết tin đã gửi cho nhóm nào.
  segment_id uuid,
  segment_name text NOT NULL DEFAULT '',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'done', 'cancelled')),
  send_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id),
  CHECK (status = 'draft' OR status = 'cancelled' OR send_at IS NOT NULL)
);
CREATE TABLE care_recipients (
  tenant_id uuid NOT NULL,
  message_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'skipped')),
  result text NOT NULL DEFAULT '',
  simulated boolean NOT NULL DEFAULT false,
  -- Mã trong liên kết từ chối nhận tin ở cuối mỗi tin.
  stop_code text NOT NULL UNIQUE,
  sent_at timestamptz,
  PRIMARY KEY (message_id, guest_id),
  FOREIGN KEY (tenant_id, message_id) REFERENCES care_messages (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, guest_id) REFERENCES guests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX care_recipients_open ON care_recipients (message_id, status) WHERE status IN ('waiting', 'sending');
CREATE INDEX care_recipients_guest ON care_recipients (guest_id, sent_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['guest_identities','care_messages','care_recipients']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
