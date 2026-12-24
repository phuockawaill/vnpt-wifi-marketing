-- Vị trí lắp từng AP. Để trống thì coi như ở ngay vị trí của điểm phát.
ALTER TABLE access_points
  ADD COLUMN lat double precision CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN lng double precision CHECK (lng BETWEEN -180 AND 180),
  ADD CONSTRAINT access_points_position CHECK ((lat IS NULL) = (lng IS NULL));
