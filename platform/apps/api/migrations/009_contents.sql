-- Mỗi nội dung trong chiến dịch có thể có ngày, giờ và nơi riêng, nằm trong lịch và phạm vi của chiến dịch.
-- Mặc định là theo chiến dịch, nên chiến dịch đã có không đổi cách chạy.
ALTER TABLE campaign_creatives
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD COLUMN starts_on date, ADD COLUMN ends_on date,
  ADD COLUMN weekdays integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  ADD COLUMN day_parts jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN targets jsonb NOT NULL DEFAULT '[]',
  ADD CHECK (ends_on >= starts_on);
