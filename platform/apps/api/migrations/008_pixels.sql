-- URL theo dõi của bên thứ ba (FR-CMP-09). Để trống là tắt.
ALTER TABLE campaigns ADD COLUMN pixel_partner text NOT NULL DEFAULT '', ADD COLUMN pixel_impression text NOT NULL DEFAULT '', ADD COLUMN pixel_click text NOT NULL DEFAULT '';

-- Bằng chứng khách cho phép bên thứ ba ghi nhận lượt xem, bấm. Gắn với thiết bị vì khách chỉ bấm nút thì chưa có hồ sơ.
CREATE TABLE pixel_consents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  device_hash text NOT NULL,
  partner text NOT NULL,
  hosts text[] NOT NULL,
  policy_version integer NOT NULL,
  location_id uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz
);
CREATE INDEX pixel_consents_device ON pixel_consents (tenant_id, device_hash);
ALTER TABLE pixel_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixel_consents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pixel_consents USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));
