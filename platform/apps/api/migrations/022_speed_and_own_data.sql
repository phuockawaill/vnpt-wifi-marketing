-- Chính sách tách đơn vị gọi current_setting một lần cho mỗi câu lệnh, thay vì một lần cho mỗi dòng. Quy tắc không đổi.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND qual = 'app_can_see(tenant_id)'
  LOOP
    EXECUTE format($p$ALTER POLICY tenant_isolation ON %I
      USING ((SELECT current_setting('app.bypass', true)) = 'on' OR tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid))$p$, t);
  END LOOP;
END $$;

-- Báo cáo và danh sách chiến dịch đếm ngay trên chỉ mục, không phải mở từng dòng sự kiện.
CREATE INDEX events_success ON events (tenant_id, ts) INCLUDE (device_hash, location_id) WHERE type = 'auth_success';
DROP INDEX events_campaign;
CREATE INDEX events_campaign ON events (campaign_id, type, ts) INCLUDE (tenant_id) WHERE campaign_id IS NOT NULL;
ALTER TABLE events SET (autovacuum_vacuum_insert_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);

-- Mã băm của trình duyệt đã gửi phiếu, để khách không để lại số điện thoại vẫn tự xem và xóa được dữ liệu của mình.
ALTER TABLE guest_devices ADD COLUMN browser_hash text;
CREATE INDEX guest_devices_browser ON guest_devices (tenant_id, browser_hash) WHERE browser_hash IS NOT NULL;
