-- Nhóm khách đã lưu, báo cáo gửi email định kỳ, khóa API, webhook.
CREATE TABLE segments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  rules jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);
CREATE UNIQUE INDEX segments_name ON segments (tenant_id, lower(name));

ALTER TABLE users
  ADD COLUMN report_every text NOT NULL DEFAULT '' CHECK (report_every IN ('', 'week', 'month', 'both')),
  -- Chỉ gửi báo cáo của kỳ kết thúc từ ngày này, để vừa bật không nhận ngay báo cáo của kỳ cũ.
  ADD COLUMN report_since date NOT NULL DEFAULT CURRENT_DATE;
CREATE TABLE report_sends (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  period text NOT NULL CHECK (period IN ('week', 'month')),
  starts_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, period, starts_on)
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  -- Vài ký tự cuối, để nhận ra khóa trong danh sách.
  hint text NOT NULL,
  scopes text[] NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid
);

CREATE TABLE webhooks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  url text NOT NULL,
  events text[] NOT NULL,
  secrets_enc bytea NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id)
);
-- Tin chờ gửi được ghi cùng giao dịch với việc sinh ra nó, nên không mất khi máy chủ tắt giữa chừng.
CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  webhook_id uuid NOT NULL,
  event text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  -- NULL = đã xong: gửi được, hoặc đã thôi thử.
  next_try_at timestamptz DEFAULT now(),
  delivered_at timestamptz,
  result text NOT NULL DEFAULT '',
  FOREIGN KEY (tenant_id, webhook_id) REFERENCES webhooks (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_try_at) WHERE next_try_at IS NOT NULL;
CREATE INDEX webhook_deliveries_hook ON webhook_deliveries (webhook_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['segments','report_sends','api_keys','webhooks','webhook_deliveries']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
