-- Đảo chiều: chiến dịch chọn Wifi Network (campaign_targets) và đặt giờ, mục tiêu ở từng network đã chọn. Bỏ kiểu gắn, tắt từ phía network.
INSERT INTO campaign_targets (tenant_id, campaign_id, type, target)
  SELECT p.tenant_id, p.campaign_id, 'network', p.network_id::text FROM network_campaigns p
   WHERE p.attached AND NOT p.off AND EXISTS (SELECT 1 FROM campaign_targets g WHERE g.campaign_id = p.campaign_id)
  ON CONFLICT DO NOTHING;
DELETE FROM network_campaigns p WHERE p.off OR NOT EXISTS (SELECT 1 FROM campaign_targets g WHERE g.campaign_id = p.campaign_id AND g.type = 'network' AND g.target = p.network_id::text);
ALTER TABLE network_campaigns DROP COLUMN attached, DROP COLUMN off;
