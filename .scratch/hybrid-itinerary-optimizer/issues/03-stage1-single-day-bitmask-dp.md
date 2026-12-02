# 03: Tầng 1 — Exact Single-Day Time-Windowed Bitmask DP

**What to build:** Xây dựng bộ tối ưu chính xác cho từng ngày bằng Quy hoạch động Bitmask (hỗ trợ tối đa 8 điểm/ngày) với cơ chế giữ tối đa 2 nhãn Pareto không trội nhau (kết thúc sớm nhất vs. điểm chất lượng cao nhất) và bộ nhớ đệm kết quả theo ngày. Bộ tối ưu kiểm tra đồng thời giờ mở cửa theo thứ dương lịch, thời gian di chuyển đường đèo đã hiệu chỉnh, chính sách nghỉ dọc đường, đệm chụp ảnh, nghỉ trưa linh hoạt và khung giờ từng ngày, đồng thời áp dụng bảng trọng số 3 tầng để ưu tiên tránh đường đèo sau hoàng hôn, né thời tiết xấu và ưu tiên mùa đẹp / giờ ghé đẹp.

**Blocked by:** 01: Nạp tri thức miền & bộ đệm định tuyến theo lượt

**Status:** ready-for-agent

- [ ] Với ngày có điểm mở cửa khung hẹp (như Chợ phiên sáng Chủ nhật `06:00–12:00` hoặc điểm săn mây `05:00`), Bitmask DP tự tìm ra thứ tự khả thi đặt điểm khung hẹp đúng giờ thay vì bị lỗi đóng cửa.
- [ ] Khi tồn tại cách xếp đưa điểm đường đèo (`isMountainPass`) lên trước giờ hoàng hôn địa phương (`SunCalc`), DP luôn chọn thứ tự đi đèo ban ngày nhờ phạt Tầng 2 (`-10,000`), kể cả khi tốn thêm vài phút chạy xe.
- [ ] Khi có dự báo thời tiết xấu hoặc ưu tiên mùa đẹp (`bestMonths`) / giờ đẹp (`bestVisitTime`), DP tối ưu chọn thứ tự có tổng điểm chất lượng cao nhất trong tập thứ tự khả thi.
- [ ] Mọi mốc giờ và nghỉ dọc đường do DP tính toán khớp quy tắc của bộ lập lịch và Constraint Validator; bộ nhớ đệm DP theo khóa ngày hoạt động ổn định và thời gian giải cho 8 điểm dưới 10 ms.

