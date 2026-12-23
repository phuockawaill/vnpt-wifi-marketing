-- Theo dõi kết nối tới thiết bị điều khiển (FR-NET-06) và trạng thái AP do thiết bị báo (FR-LOC-04).
ALTER TABLE networks ADD COLUMN checked_at timestamptz, ADD COLUMN check_message text NOT NULL DEFAULT '', ADD COLUMN check_failures integer NOT NULL DEFAULT 0;
ALTER TABLE access_points ADD COLUMN reported_online boolean, ADD COLUMN reported_at timestamptz;
