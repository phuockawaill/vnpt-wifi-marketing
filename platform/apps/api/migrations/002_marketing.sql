-- Quảng cáo, chiến dịch, hồ sơ khách, voucher.

-- Tài nguyên lưu trong CSDL để bản chạy một máy không cần kho file riêng.
CREATE TABLE assets (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'video')),
  bytes integer NOT NULL,
  width integer,
  height integer,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TABLE asset_files (
  tenant_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  variant text NOT NULL,
  mime text NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (asset_id, variant),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
-- Ảnh và video đã nén sẵn: không nén lần nữa, và đọc được từng đoạn cho video.
ALTER TABLE asset_files ALTER COLUMN data SET STORAGE EXTERNAL;

CREATE TABLE creatives (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  -- Trạng thái của bản đang soạn; bản đã duyệt gần nhất nằm ở approved_version_id và vẫn chạy khi bản mới chờ duyệt.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'archived')),
  reject_reason text NOT NULL DEFAULT '',
  current_version_id uuid,
  approved_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE TABLE creative_versions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  version_no integer NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  UNIQUE (creative_id, version_no),
  FOREIGN KEY (tenant_id, creative_id) REFERENCES creatives (tenant_id, id)
);

CREATE TABLE campaigns (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  brand_user_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  weekdays integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  day_parts jsonb NOT NULL DEFAULT '[]',
  priority integer NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
  kpi_total integer NOT NULL DEFAULT 0 CHECK (kpi_total >= 0),
  kpi_daily integer NOT NULL DEFAULT 0 CHECK (kpi_daily >= 0),
  freq_cap_daily integer NOT NULL DEFAULT 0 CHECK (freq_cap_daily >= 0),
  audience jsonb,
  landing_url text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  deleted_at timestamptz,
  CHECK (ends_on >= starts_on),
  UNIQUE (tenant_id, id)
);
CREATE INDEX campaigns_tenant ON campaigns (tenant_id, status);
CREATE TABLE campaign_creatives (
  tenant_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  weight integer NOT NULL CHECK (weight BETWEEN 1 AND 100),
  PRIMARY KEY (campaign_id, creative_id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id),
  FOREIGN KEY (tenant_id, creative_id) REFERENCES creatives (tenant_id, id)
);
-- Không có dòng nào = mọi địa điểm. target là mã địa điểm, mã network, loại địa điểm hoặc tên xã phường.
CREATE TABLE campaign_targets (
  tenant_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('location', 'network', 'category', 'ward')),
  target text NOT NULL,
  kpi_daily integer NOT NULL DEFAULT 0,
  PRIMARY KEY (campaign_id, type, target),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id)
);

-- Khách: SĐT và email chỉ lưu dạng mã hóa, tra cứu bằng băm có khóa.
CREATE TABLE guests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  display_name text NOT NULL DEFAULT '',
  phone_enc bytea, phone_hash text, phone_mask text NOT NULL DEFAULT '',
  email_enc bytea, email_mask text NOT NULL DEFAULT '',
  gender text NOT NULL DEFAULT '' CHECK (gender IN ('', 'male', 'female', 'other')),
  birth_year integer,
  source text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_location_id uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX guests_phone ON guests (tenant_id, phone_hash);
CREATE INDEX guests_seen ON guests (tenant_id, last_seen_at);
CREATE TABLE guest_devices (
  tenant_id uuid NOT NULL,
  device_hash text NOT NULL,
  guest_id uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, device_hash),
  FOREIGN KEY (tenant_id, guest_id) REFERENCES guests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX guest_devices_guest ON guest_devices (guest_id);

CREATE TABLE privacy_policies (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  version integer NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  PRIMARY KEY (tenant_id, version)
);
CREATE TABLE consents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  policy_version integer NOT NULL,
  purposes text[] NOT NULL,
  channel text NOT NULL,
  location_id uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  FOREIGN KEY (tenant_id, guest_id) REFERENCES guests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX consents_guest ON consents (guest_id);
CREATE TABLE survey_answers (
  tenant_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  question_key text NOT NULL,
  question text NOT NULL,
  value jsonb NOT NULL,
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guest_id, creative_id, question_key),
  FOREIGN KEY (tenant_id, guest_id) REFERENCES guests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX survey_answers_creative ON survey_answers (creative_id);

CREATE TABLE otp_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  purpose text NOT NULL CHECK (purpose IN ('connect', 'privacy')),
  phone_hash text NOT NULL,
  code_hash text NOT NULL,
  ap_key text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX otp_requests_phone ON otp_requests (tenant_id, phone_hash, created_at);
CREATE INDEX otp_requests_ap ON otp_requests (tenant_id, ap_key, created_at);

CREATE TABLE voucher_batches (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  ssid text NOT NULL DEFAULT '',
  quantity integer NOT NULL,
  -- NULL = mọi địa điểm; 0 thiết bị = không giới hạn.
  location_id uuid,
  devices_per_code integer NOT NULL CHECK (devices_per_code >= 0),
  duration_min integer NOT NULL CHECK (duration_min > 0),
  expire_from text NOT NULL CHECK (expire_from IN ('created', 'first_use')),
  down_kbps integer NOT NULL DEFAULT 0,
  up_kbps integer NOT NULL DEFAULT 0,
  quota_mb integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES locations (tenant_id, id)
);
CREATE TABLE vouchers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  code text NOT NULL,
  first_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES voucher_batches (tenant_id, id)
);
CREATE INDEX vouchers_batch ON vouchers (batch_id);
CREATE TABLE voucher_devices (
  tenant_id uuid NOT NULL,
  voucher_id uuid NOT NULL,
  device_hash text NOT NULL,
  first_used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (voucher_id, device_hash),
  FOREIGN KEY (tenant_id, voucher_id) REFERENCES vouchers (tenant_id, id)
);
CREATE INDEX voucher_devices_device ON voucher_devices (tenant_id, device_hash);

ALTER TABLE events ADD COLUMN campaign_id uuid, ADD COLUMN creative_id uuid;
CREATE INDEX events_campaign ON events (campaign_id, type, ts) WHERE campaign_id IS NOT NULL;
CREATE INDEX events_device ON events (tenant_id, device_hash, ts);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['assets','asset_files','creatives','creative_versions','campaigns','campaign_creatives','campaign_targets',
    'guests','guest_devices','privacy_policies','consents','survey_answers','otp_requests','voucher_batches','vouchers','voucher_devices']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
