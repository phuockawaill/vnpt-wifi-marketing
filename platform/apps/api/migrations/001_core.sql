-- Mọi bảng có tenant_id đều bật Row-Level Security. Ứng dụng đặt app.tenant_id cho từng
-- giao dịch; app.bypass chỉ dùng cho việc của hệ thống (đăng nhập, cổng khách, Super Admin).

CREATE FUNCTION app_can_see(row_tenant uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.bypass', true) = 'on'
      OR row_tenant = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  code text NOT NULL,
  contact_name text NOT NULL DEFAULT '',
  contact_email text NOT NULL DEFAULT '',
  contact_phone text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  locale text NOT NULL DEFAULT 'vi',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz
);
CREATE UNIQUE INDEX tenants_code ON tenants (lower(code));

CREATE TABLE licenses (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id),
  max_aps integer NOT NULL CHECK (max_aps >= 0),
  starts_on date NOT NULL,
  expires_on date NOT NULL,
  features jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  CHECK (expires_on >= starts_on)
);
CREATE TABLE license_notices (
  license_id uuid NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  expires_on date NOT NULL,
  days integer NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (license_id, expires_on, days)
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  tenant_id uuid REFERENCES tenants(id),
  email text NOT NULL,
  username text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  role text NOT NULL CHECK (role IN ('super_admin', 'tenant_admin', 'location_owner', 'brand')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked')),
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  CHECK ((role = 'super_admin') = (tenant_id IS NULL))
);
CREATE UNIQUE INDEX users_email ON users (lower(email));
CREATE UNIQUE INDEX users_username ON users (lower(username));

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  prev_hash text,
  rotated_at timestamptz,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_sessions_user ON user_sessions (user_id);
CREATE INDEX user_sessions_prev ON user_sessions (prev_hash);

CREATE TABLE password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE networks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  network_key text NOT NULL UNIQUE,
  vendor text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  secrets_enc bytea,
  session_defaults jsonb NOT NULL,
  landing_url text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);

CREATE TABLE locations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  network_id uuid NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  province text NOT NULL DEFAULT '',
  ward text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  lat double precision CHECK (lat BETWEEN -90 AND 90),
  lng double precision CHECK (lng BETWEEN -180 AND 180),
  owner_user_id uuid REFERENCES users(id),
  landing_url text NOT NULL DEFAULT '',
  session_overrides jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, network_id) REFERENCES networks (tenant_id, id)
);
CREATE UNIQUE INDEX locations_name ON locations (tenant_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX locations_owner ON locations (owner_user_id);

CREATE TABLE access_points (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  location_id uuid NOT NULL,
  name text NOT NULL,
  model text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES locations (tenant_id, id)
);
CREATE INDEX access_points_location ON access_points (location_id) WHERE deleted_at IS NULL;

-- Khóa chính là MAC nên mỗi MAC chỉ có một chủ trên toàn hệ thống, kể cả khác tenant.
CREATE TABLE ap_macs (
  mac macaddr PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ap_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('lan', '24', '5')),
  UNIQUE (ap_id, kind),
  FOREIGN KEY (tenant_id, ap_id) REFERENCES access_points (tenant_id, id)
);

CREATE TABLE events (
  id uuid PRIMARY KEY,
  ts timestamptz NOT NULL,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  network_id uuid NOT NULL,
  location_id uuid,
  ap_id uuid,
  type text NOT NULL,
  auth_method text NOT NULL DEFAULT '',
  device_hash text NOT NULL,
  os text NOT NULL DEFAULT '',
  device_type text NOT NULL DEFAULT '',
  browser text NOT NULL DEFAULT '',
  latency_ms integer,
  props jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX events_tenant_ts ON events (tenant_id, ts);
CREATE INDEX events_location_ts ON events (location_id, ts);

-- Lần đầu và lần cuối một thiết bị (MAC đã băm) kết nối trong một tenant.
CREATE TABLE devices (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  device_hash text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  visits integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, device_hash)
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  tenant_id uuid,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  action text NOT NULL,
  resource text NOT NULL,
  resource_id text,
  before jsonb,
  after jsonb,
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT ''
);
CREATE INDEX audit_logs_tenant ON audit_logs (tenant_id, id);
CREATE FUNCTION audit_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs chỉ được ghi thêm';
END $$;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_is_append_only();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['licenses','users','networks','locations','access_points','ap_macs','events','devices','audit_logs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    -- FORCE: chính sách áp cả cho chủ sở hữu bảng, vì ứng dụng kết nối bằng tài khoản đó.
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
