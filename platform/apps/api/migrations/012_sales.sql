-- Gói quảng cáo, báo giá, đơn hàng, thu tiền và đối soát với chủ địa điểm. Tiền là số nguyên, đơn vị đồng.
CREATE TABLE ad_packages (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  pricing text NOT NULL CHECK (pricing IN ('cpm', 'cpc', 'fixed')),
  unit_price bigint NOT NULL CHECK (unit_price >= 0),
  quantity bigint NOT NULL CHECK (quantity > 0),
  note text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);
CREATE INDEX ad_packages_tenant ON ad_packages (tenant_id);

CREATE TABLE ad_orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  customer_name text NOT NULL,
  customer_info text NOT NULL DEFAULT '',
  brand_user_id uuid REFERENCES users(id),
  discount_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  vat_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (vat_pct BETWEEN 0 AND 100),
  valid_until date NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'cancelled')),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX ad_orders_code ON ad_orders (tenant_id, code);
CREATE INDEX ad_orders_brand ON ad_orders (brand_user_id);

CREATE TABLE ad_order_items (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  position integer NOT NULL,
  name text NOT NULL,
  pricing text NOT NULL CHECK (pricing IN ('cpm', 'cpc', 'fixed')),
  unit_price bigint NOT NULL CHECK (unit_price >= 0),
  quantity bigint NOT NULL CHECK (quantity > 0),
  campaign_id uuid,
  FOREIGN KEY (tenant_id, order_id) REFERENCES ad_orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id)
);
CREATE INDEX ad_order_items_order ON ad_order_items (order_id);
CREATE INDEX ad_order_items_campaign ON ad_order_items (campaign_id);

CREATE TABLE ad_payments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  FOREIGN KEY (tenant_id, order_id) REFERENCES ad_orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ad_payments_order ON ad_payments (order_id);

-- Phần doanh thu quảng cáo chia cho chủ địa điểm.
ALTER TABLE locations ADD COLUMN share_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (share_pct BETWEEN 0 AND 100);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ad_packages','ad_orders','ad_order_items','ad_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id))', t);
  END LOOP;
END $$;
