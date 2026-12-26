-- Khách hàng đặt quảng cáo: bên trả tiền cho đơn và đứng tên chiến dịch. Khác với khách vào WiFi (bảng guests).
CREATE TABLE ad_customers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  tax_code text NOT NULL DEFAULT '',
  contact_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  brand_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX ad_customers_name ON ad_customers (tenant_id, lower(name));

-- Đơn giữ bản sao tên và thông tin lúc lập, để sửa hồ sơ khách hàng không làm đổi báo giá đã gửi.
ALTER TABLE ad_orders ADD COLUMN customer_id uuid, ADD FOREIGN KEY (tenant_id, customer_id) REFERENCES ad_customers (tenant_id, id);
CREATE INDEX ad_orders_customer ON ad_orders (customer_id);
ALTER TABLE campaigns ADD COLUMN customer_id uuid, ADD FOREIGN KEY (tenant_id, customer_id) REFERENCES ad_customers (tenant_id, id);
CREATE INDEX campaigns_customer ON campaigns (customer_id);

-- Đơn đã có: mỗi tên thành một khách hàng, lấy thông tin ở đơn mới nhất.
INSERT INTO ad_customers (id, tenant_id, name, address, brand_user_id)
  SELECT DISTINCT ON (tenant_id, lower(btrim(customer_name))) gen_random_uuid(), tenant_id, btrim(customer_name), customer_info, brand_user_id
    FROM ad_orders ORDER BY tenant_id, lower(btrim(customer_name)), id DESC;
UPDATE ad_orders o SET customer_id = c.id FROM ad_customers c WHERE c.tenant_id = o.tenant_id AND lower(c.name) = lower(btrim(o.customer_name));
UPDATE campaigns c SET customer_id = o.customer_id FROM ad_order_items i JOIN ad_orders o ON o.id = i.order_id WHERE i.campaign_id = c.id AND o.status <> 'cancelled';

ALTER TABLE ad_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ad_customers USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));
