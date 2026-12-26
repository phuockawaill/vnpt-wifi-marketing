-- Lần gần nhất thiết bị gọi tới từng mạng, giữ lại khi máy chủ khởi động lại.
CREATE TABLE network_calls (
  network_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  calls jsonb NOT NULL,
  FOREIGN KEY (tenant_id, network_id) REFERENCES networks (tenant_id, id) ON DELETE CASCADE
);

-- Lần gần nhất AP tự báo còn sống (WiFiDog gửi mỗi phút).
ALTER TABLE access_points ADD COLUMN pinged_at timestamptz;

-- Phiên mạng do thiết bị báo về (RADIUS accounting, WiFiDog counters). Chỉ có số đo, không có thông tin nhận ra khách.
CREATE TABLE device_sessions (
  network_id uuid NOT NULL,
  session text NOT NULL,
  tenant_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  ended boolean NOT NULL DEFAULT false,
  bytes_down bigint NOT NULL DEFAULT 0,
  bytes_up bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (network_id, session),
  FOREIGN KEY (tenant_id, network_id) REFERENCES networks (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX device_sessions_time ON device_sessions (tenant_id, updated_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['network_calls','device_sessions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
