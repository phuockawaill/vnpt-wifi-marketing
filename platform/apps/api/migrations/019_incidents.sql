-- Lúc bắt đầu mất kết nối, để biết sự cố có từ bao giờ và bỏ qua lần rớt ngắn.
ALTER TABLE access_points ADD COLUMN down_since timestamptz;
ALTER TABLE networks ADD COLUMN failing_since timestamptz;

-- place: AP ở một địa điểm mất tín hiệu; network: thiết bị điều khiển không trả lời; manual: người dùng tự báo.
CREATE TABLE incidents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('place', 'network', 'manual')),
  title text NOT NULL,
  location_id uuid,
  network_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'doing', 'done')),
  assignee_id uuid REFERENCES users(id),
  assignee_name text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK ((status = 'done') = (resolved_at IS NOT NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES locations (tenant_id, id),
  FOREIGN KEY (tenant_id, network_id) REFERENCES networks (tenant_id, id)
);
CREATE INDEX incidents_tenant ON incidents (tenant_id, status);
CREATE UNIQUE INDEX incidents_place ON incidents (location_id) WHERE kind = 'place' AND status <> 'done';
CREATE UNIQUE INDEX incidents_network ON incidents (network_id) WHERE kind = 'network' AND status <> 'done';

-- Diễn biến của từng sự cố. actor_name rỗng là hệ thống tự ghi.
CREATE TABLE incident_notes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL,
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX incident_notes_incident ON incident_notes (incident_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['incidents','incident_notes']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
