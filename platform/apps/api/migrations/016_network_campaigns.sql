-- Chiến dịch ở từng Wifi Network: gắn thêm, tắt riêng, hẹn giờ và mục tiêu riêng. Không có dòng nào thì theo đúng chiến dịch.
CREATE TABLE network_campaigns (
  tenant_id uuid NOT NULL,
  network_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  -- attached: chạy ở mọi điểm của network, dù phần nơi áp dụng của chiến dịch không có network này.
  attached boolean NOT NULL DEFAULT false,
  off boolean NOT NULL DEFAULT false,
  -- Giờ địa phương của đơn vị.
  starts_at timestamp,
  ends_at timestamp,
  weekdays integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  day_parts jsonb NOT NULL DEFAULT '[]',
  goal_type text NOT NULL DEFAULT 'time' CHECK (goal_type IN ('time', 'visits', 'phones', 'surveys')),
  goal_value integer NOT NULL DEFAULT 0 CHECK (goal_value >= 0),
  on_goal text NOT NULL DEFAULT 'stop' CHECK (on_goal IN ('stop', 'report')),
  -- Đếm mục tiêu từ lúc này khi không đặt giờ bắt đầu.
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, campaign_id),
  FOREIGN KEY (tenant_id, network_id) REFERENCES networks (tenant_id, id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id),
  CHECK (ends_at > starts_at)
);
CREATE INDEX network_campaigns_campaign ON network_campaigns (campaign_id);
ALTER TABLE network_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE network_campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON network_campaigns USING (app_can_see(tenant_id)) WITH CHECK (app_can_see(tenant_id));
