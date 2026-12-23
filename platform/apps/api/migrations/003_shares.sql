-- Liên kết công khai có hạn: xem trước trang quảng cáo, hoặc số liệu tổng hợp của một chiến dịch.
CREATE TABLE share_links (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('creative', 'campaign')),
  target_id uuid NOT NULL,
  -- Trang quảng cáo: đúng bản được chia sẻ, không tự đổi khi người tạo sửa tiếp.
  version_id uuid,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid
);
CREATE INDEX share_links_target ON share_links (target_id);
ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON share_links USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));
