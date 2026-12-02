# 02: Chỉ mục không gian PostGIS & truy vấn lân cận

**What to build:** Đưa PostGIS vào vận hành thực chất trên bảng điểm đến với cột tọa độ địa lý chuẩn WGS84 (`geography(Point, 4326)`), backfill dữ liệu hiện có, trigger tự đồng bộ khi thêm/sửa `latitude`/`longitude`, và chỉ mục không gian `GIST` trên môi trường Neon Development. Xây dựng dịch vụ truy vấn điểm đến lân cận sử dụng `ST_DWithin` (bán kính mặc định 25 km, tối đa 12 ứng viên) và sắp xếp trắc địa theo `ST_Distance` / toán tử KNN `<->`, kèm cơ chế fallback Haversine minh bạch khi chạy offline không có CSDL và mở rộng về toàn danh mục khi vùng thưa điểm rỗng.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Schema và migration bổ sung tạo cột `location geography(Point, 4326)`, backfill toàn bộ điểm đến hiện có, trigger `BEFORE INSERT OR UPDATE OF latitude, longitude` tự đồng bộ và chỉ mục `GIST`.
- [ ] Migration được áp dụng thành công lên Neon Development (đã xác minh đúng endpoint Development, không chạm Production).
- [ ] Dịch vụ truy vấn lân cận dùng `ST_DWithin` và sắp xếp theo khoảng cách trắc địa `<->` trên DB thật, trả đúng tập điểm công khai hợp lệ (`VISIBLE`, chưa xóa mềm) theo thứ tự gần nhất.
- [ ] Khi không có kết nối DB hoặc bán kính 25 km không có ứng viên khả thi, dịch vụ tự fallback mượt sang Haversine / toàn danh mục công khai.
- [ ] Integration test chạy trên Neon Development chứng minh trigger tự cập nhật `location` khi sửa tọa độ và truy vấn PostGIS trả kết quả chính xác, sau đó dọn sạch dữ liệu tạm.

