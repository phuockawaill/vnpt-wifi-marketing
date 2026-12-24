-- Nhóm quyền: tài khoản có vai trò "staff" làm được đúng những gì các nhóm của mình cho phép.
-- groups chứa mã nhóm có sẵn trong phần mềm hoặc id của nhóm tự tạo.
ALTER TABLE users DROP CONSTRAINT users_role_check, DROP CONSTRAINT users_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('super_admin', 'tenant_admin', 'location_owner', 'brand', 'staff')),
  -- Nhân viên thuộc nền tảng (tenant_id rỗng) hoặc thuộc một đơn vị.
  ADD CONSTRAINT users_check CHECK (CASE role WHEN 'super_admin' THEN tenant_id IS NULL WHEN 'staff' THEN true ELSE tenant_id IS NOT NULL END),
  ADD COLUMN groups text[] NOT NULL DEFAULT '{}',
  ADD COLUMN all_units boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT users_groups CHECK ((role = 'staff') = (groups <> '{}')),
  ADD CONSTRAINT users_all_units CHECK (NOT all_units OR (role = 'staff' AND tenant_id IS NULL));

CREATE TABLE access_groups (
  id uuid PRIMARY KEY,
  -- Rỗng: nhóm của khu quản trị hệ thống. Có giá trị: nhóm riêng của đơn vị đó.
  tenant_id uuid REFERENCES tenants(id),
  name text NOT NULL,
  area text NOT NULL CHECK (area IN ('system', 'unit')),
  -- {"ads": "edit", "report": "view"}. Quyền cụ thể của từng mức nằm trong access.ts.
  levels jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  CHECK (area = 'unit' OR tenant_id IS NULL)
);
CREATE UNIQUE INDEX access_groups_name ON access_groups (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'), lower(name));
ALTER TABLE access_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access_groups USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));

-- Các đơn vị mà nhân viên hệ thống được vào làm việc, khi không phải là mọi đơn vị.
CREATE TABLE user_units (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  PRIMARY KEY (user_id, tenant_id)
);
ALTER TABLE user_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_units FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_units USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));
