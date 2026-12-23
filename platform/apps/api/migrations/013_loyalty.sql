-- Ngày sinh dạng MM-DD, không có năm: đủ để chúc mừng mà không lấy thừa dữ liệu.
ALTER TABLE guests ADD COLUMN birthday text CHECK (birthday ~ '^[0-1][0-9]-[0-3][0-9]$');
CREATE INDEX guests_birthday ON guests (tenant_id, birthday) WHERE birthday IS NOT NULL;

-- Tin tự động: mỗi ngày tìm khách tới dịp rồi tạo một tin, tin đó đi theo đúng đường gửi và giới hạn của tin thường.
CREATE TABLE care_rules (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('birthday', 'winback')),
  -- birthday: gửi trước mấy ngày. winback: đã mấy ngày không quay lại.
  days integer NOT NULL CHECK (days BETWEEN 0 AND 365),
  channel text NOT NULL CHECK (channel IN ('sms', 'zalo')),
  body text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  last_run_on date,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id)
);
ALTER TABLE care_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE care_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON care_rules USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));

ALTER TABLE care_messages ADD COLUMN rule_id uuid REFERENCES care_rules(id) ON DELETE SET NULL;
CREATE INDEX care_messages_rule ON care_messages (rule_id) WHERE rule_id IS NOT NULL;
