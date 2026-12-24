-- Các sóng (SSID) mà AP của một Wifi Network cùng phát: [{id, name, kind: guest|vip|staff, vlan, limits}].
ALTER TABLE networks ADD COLUMN ssids jsonb NOT NULL DEFAULT '[]';
-- Chiến dịch chỉ chạy ở vài sóng của network. Rỗng = mọi sóng.
ALTER TABLE network_campaigns ADD COLUMN ssids uuid[] NOT NULL DEFAULT '{}';
-- Thời gian, tốc độ, dung lượng riêng cho khách vào bằng chiến dịch này. Trường không có thì theo sóng, địa điểm, network.
ALTER TABLE campaigns ADD COLUMN session_limits jsonb NOT NULL DEFAULT '{}';
-- Chọn thẳng một AP: ở AP đó chiến dịch này được chọn trước mọi chiến dịch khác.
ALTER TABLE campaign_targets DROP CONSTRAINT campaign_targets_type_check, ADD CONSTRAINT campaign_targets_type_check CHECK (type IN ('location', 'network', 'category', 'ward', 'ap'));
