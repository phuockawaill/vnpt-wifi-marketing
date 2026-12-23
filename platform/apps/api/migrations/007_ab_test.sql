-- Thử nghiệm A/B giữa các trang quảng cáo của một chiến dịch.
-- rotate: mỗi lượt xem chọn một trang theo trọng số. test: mỗi thiết bị chỉ thấy một trang. auto: như test, tự dồn khách cho trang tốt hơn.
ALTER TABLE campaigns ADD COLUMN split text NOT NULL DEFAULT 'rotate' CHECK (split IN ('rotate', 'test', 'auto'));
-- Mốc bắt đầu tính số liệu; đặt lại khi đổi danh sách trang hoặc duyệt nội dung mới, để không cộng lẫn hai nội dung khác nhau.
ALTER TABLE campaigns ADD COLUMN split_since timestamptz;
