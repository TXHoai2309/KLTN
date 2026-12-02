# Báo cáo thu thập & kiểm định dữ liệu giao thông (Zero-API Polite Crawler)

- **Thời điểm chạy:** `2026-12-02T04:52:18.797Z`
- **Crawler User-Agent:** `KLTN-HaGiang-TransitCrawler/1.0 (+academic-thesis; polite-rate-limited)`
- **Tổng nguồn kiểm tra:** 18 (OK: 18, Bị chặn bởi robots/WAF & bỏ qua đúng luật: 0, Lỗi: 0)
- **Không dùng API bên thứ 3:** 0 SerpApi, 0 Google Places/Routes, 0 OpenAI LLM — 100% parse HTML công khai tuân thủ `robots.txt` + bộ bóc tách tiếng Việt tất định.

## 1. Phạm vi quận/huyện đã thu thập cho 6 địa phương demo (Wikipedia CC BY-SA 4.0)

| Địa phương | Số quận/huyện/thị xã | Một số đơn vị tiêu biểu | Content SHA-256 (8 ký tự đầu) |
| --- | ---: | --- | --- |
| Hà Nội | 30 | Ba Đình, Ba Vì, Bắc Từ Liêm, Cầu Giấy, Chương Mỹ, Đan Phượng, Đông Anh, Đống Đa… | `4d1e407f` |
| Hải Phòng | 15 | An Dương, An Lão, Bạch Long Vĩ, Cát Hải, Dương Kinh, Đồ Sơn, Hải An, Hồng Bàng… | `4d1e407f` |
| Thái Bình | 8 | Đông Hưng, Hưng Hà, Kiến Xương, Quỳnh Phụ, Thái Bình, Thái Thụy, Tiền Hải, Vũ Thư | `4d1e407f` |
| Nghệ An | 20 | Anh Sơn, Con Cuông, Diễn Châu, Đô Lương, Hoàng Mai, Hưng Nguyên, Kỳ Sơn, Nam Đàn… | `4d1e407f` |
| Đà Nẵng | 8 | Cẩm Lệ, Hải Châu, Hòa Vang, Hoàng Sa, Liên Chiểu, Ngũ Hành Sơn, Sơn Trà, Thanh Khê | `4d1e407f` |
| TP. Hồ Chí Minh | 22 | Bình Chánh, Bình Tân, Bình Thạnh, Cần Giờ, Củ Chi, Gò Vấp, Hóc Môn, Nhà Bè… | `4d1e407f` |

## 2. Tuyến xe khách chạy thẳng lên TP Hà Giang

| Địa phương | Quãng đường | Giá vé đơn tham khảo (VNĐ) | Thời gian ước tính | Khung giờ xuất bến tiêu biểu | Nhà xe & SĐT trích xuất | Nguồn |
| --- | ---: | --- | --- | --- | --- | --- |
| Hà Nội → TP Hà Giang | ~320 km | 250.000 – 450.000đ | ~6.2 giờ | 05:50, 06:00, 07:00, 08:00, 08:15, 09:00 | Nhà xe Bằng Phấn (0917.898.898), Nhà xe Quang Nghị (0949.744.733), Nhà xe Quang Tuyến (0588.235.235), Nhà xe Quang Đạo (0916.930.111), Nhà xe Ngọc Sơn (0916.930.111), Nhà xe Cầu Mè (0916.930.111), Nhà xe Quang Giang (0916.930.111), Nhà xe Mạnh Quân (0965.282.588), Nhà xe Ngọc Cường (0857.442.266), Nhà xe Thắng Linh (0916.930.111), Nhà xe Minh Cương (0916.930.111) | [link](https://xekhachhanoihagiang.vn/tuyen-xe/ha-noi-ha-giang), [link](https://xebangphan.vn/ve-xe-ha-noi-ha-giang), [link](https://xequangnghihagiang.vn/xe-ha-noi-ha-giang), [link](https://xemanhquan.vn/), [link](https://xedihagiang.vn/xe-limousine-ha-noi-ha-giang-ngoc-cuong/), [link](https://vexehagiang.vn/xe-quang-tuyen.html), [link](https://xekhachhanoihagiang.vn/nha-xe/thang-linh), [link](https://xekhachhanoihagiang.vn/nha-xe/minh-cuong) |
| Hải Phòng → TP Hà Giang | ~420 km | 300.000 – 450.000đ | ~8.2 giờ | 06:15, 18:00, 19:00 | Nhà xe Kết Đoàn (0988.911.777), Nhà xe Bằng Phấn (0917.898.898), Nhà xe Quang Nghị (0949.744.733), Nhà xe Quang Tuyến (0588.235.235) | [link](https://ketdoanbus.com/hai-phong-di-ha-giang), [link](https://xebangphan.vn/xe-bang-phan-ha-giang-hai-phong), [link](https://xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang) |
| Thái Bình → TP Hà Giang | ~400 km | 350.000 – 350.000đ | ~8.0 giờ | 06:00, 17:00 | Nhà xe Quang Nghị (0949.744.733) | [link](https://xekhachhanoihagiang.vn/tuyen-xe/thai-binh-ha-giang) |
| Nghệ An → TP Hà Giang | ~650 km | 500.000 – 600.000đ | ~13.0 giờ | 16:00 | Nhà xe Cường Hà (0916.930.111), Nhà xe Quang Nghị (0949.744.733) | [link](https://xekhachhanoihagiang.vn/tuyen-xe/nghe-an-ha-giang) |

## 3. Tuyến tàu hỏa về Ga Hà Nội (đối chiếu lý trình Wikipedia + bảng giờ công khai)

- **Tổng số nhà ga tuyến Thống Nhất đã bóc từ Wikipedia:** 175 ga.

| Ga đi → Ga đến | Lý trình đường sắt | Thời gian chạy | Ghế mềm tham khảo | Giường nằm tham khảo | Mác tàu | Nguồn |
| --- | ---: | --- | --- | --- | --- | --- |
| Ga Vinh ⇄ Ga Hà Nội | ~319 km | 5h45 – 7h40 | 280.000 – 380.000đ | 450.000 – 850.000đ | SE1, SE3, SE5, SE7, SE9, SE19, NA1 | [link](https://vetau247.vn/tau-ha-noi-vinh) |
| Ga Đà Nẵng ⇄ Ga Hà Nội | ~791 km | 15h00 – 17h00 | 700.000 – 950.000đ | 950.000 – 1.850.000đ | SE1, SE3, SE5, SE7, SE9, SE19 | [link](https://vetau247.vn/tau-ha-noi-da-nang) |
| Ga Sài Gòn ⇄ Ga Hà Nội | ~1.726 km | 31h00 – 33h10 | 1.350.000 – 1.580.000đ | 1.750.000 – 3.150.000đ | SE2, SE4, SE6, SE8, SE10, SE12 | [link](https://vetau247.vn/tau-sai-gon-ha-noi) |

## 4. Nhật ký kiểm soát tuân thủ (`robots.txt` & chính sách anti-bot)

| Nguồn | Adapter | Trạng thái | HTTP | SHA-256 | Ghi chú |
| --- | --- | --- | ---: | --- | --- |
| https://vi.wikipedia.org/wiki/Danh_s%C3%A1ch_%C4%91%C6%A1n_v%E1%BB%8B_h%C3%A0nh_ch%C3%ADnh_c%E1%BA%A5p_huy%E1%BB%87n_c%E1%BB%A7a_Vi%E1%BB%87t_Nam | `wikipedia-districts` | `NOT_MODIFIED` | 304 | `4d1e407f8f` | Loaded from local crawl cache (--offline) |
| https://vi.wikipedia.org/wiki/Danh_s%C3%A1ch_nh%C3%A0_ga_thu%E1%BB%99c_tuy%E1%BA%BFn_%C4%91%C6%B0%E1%BB%9Dng_s%E1%BA%AFt_Th%E1%BB%91ng_Nh%E1%BA%A5t | `wikipedia-rail` | `NOT_MODIFIED` | 304 | `fcb2d25275` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/tuyen-xe/ha-noi-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `06b494ee84` | Loaded from local crawl cache (--offline) |
| https://xebangphan.vn/ve-xe-ha-noi-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `0d7f6e94ad` | Loaded from local crawl cache (--offline) |
| https://xequangnghihagiang.vn/xe-ha-noi-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `adac08dfa0` | Loaded from local crawl cache (--offline) |
| https://xemanhquan.vn/ | `coach-route-html` | `NOT_MODIFIED` | 304 | `1bc4c8d466` | Loaded from local crawl cache (--offline) |
| https://xedihagiang.vn/xe-limousine-ha-noi-ha-giang-ngoc-cuong/ | `coach-route-html` | `NOT_MODIFIED` | 304 | `e9d2f9e3bd` | Loaded from local crawl cache (--offline) |
| https://vexehagiang.vn/xe-quang-tuyen.html | `coach-route-html` | `NOT_MODIFIED` | 304 | `0fc4f1459f` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/nha-xe/thang-linh | `coach-route-html` | `NOT_MODIFIED` | 304 | `6f8901ad13` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/nha-xe/minh-cuong | `coach-route-html` | `NOT_MODIFIED` | 304 | `7cb9fee685` | Loaded from local crawl cache (--offline) |
| https://ketdoanbus.com/hai-phong-di-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `c82eb52028` | Loaded from local crawl cache (--offline) |
| https://xebangphan.vn/xe-bang-phan-ha-giang-hai-phong | `coach-route-html` | `NOT_MODIFIED` | 304 | `c50aa3ee6d` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `1ff833170b` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/tuyen-xe/thai-binh-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `dc5f7daf6c` | Loaded from local crawl cache (--offline) |
| https://xekhachhanoihagiang.vn/tuyen-xe/nghe-an-ha-giang | `coach-route-html` | `NOT_MODIFIED` | 304 | `5423a91f5a` | Loaded from local crawl cache (--offline) |
| https://vetau247.vn/tau-ha-noi-vinh | `rail-timetable-html` | `NOT_MODIFIED` | 304 | `6b91f6ee7d` | Loaded from local crawl cache (--offline) |
| https://vetau247.vn/tau-ha-noi-da-nang | `rail-timetable-html` | `NOT_MODIFIED` | 304 | `9df1787576` | Loaded from local crawl cache (--offline) |
| https://vetau247.vn/tau-sai-gon-ha-noi | `rail-timetable-html` | `NOT_MODIFIED` | 304 | `95ea4cbee1` | Loaded from local crawl cache (--offline) |
