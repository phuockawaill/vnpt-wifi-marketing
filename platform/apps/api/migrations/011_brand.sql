-- Tên miền riêng của đơn vị cho cổng khách. Chỉ dùng khi đã kiểm tra tên miền trỏ đúng về phần mềm này.
ALTER TABLE tenants ADD COLUMN domain text, ADD COLUMN domain_ok_at timestamptz, ADD COLUMN domain_error text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX tenants_domain ON tenants (domain) WHERE domain_ok_at IS NOT NULL;
