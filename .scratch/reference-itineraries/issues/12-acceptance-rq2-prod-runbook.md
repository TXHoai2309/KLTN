# 12: Nghiệm thu, thống kê RQ2, hướng dẫn lên prod

**What to build:** Toàn bộ tính năng chạy đúng trên Dev từ đầu đến cuối. Có số liệu cho khóa luận: bao nhiêu lịch tham khảo qua kiểm tra ngay khi xuất bản, bao nhiêu chuyến sao chép phải chỉnh lại. Tài liệu được cập nhật. Có danh sách bước để chủ dự án tự chạy trên prod.

**Blocked by:** 04, 05, 08, 10, 11

**Status:** ready-for-agent

- [ ] Typecheck, build và toàn bộ test đều qua. Lỗi có sẵn từ trước được ghi rõ, không bị che.
- [ ] Kiểm tra trên trình duyệt trên Dev: Guest xem và lọc; người dùng sao chép một lịch săn mây và một lịch vùng xa; Admin xuất bản bị từ chối rồi xuất bản đạt.
- [ ] Thống kê RQ2 chỉ dùng số liệu tổng hợp từ nguồn gốc lịch tham khảo, không lộ dữ liệu cá nhân.
- [ ] Cập nhật `docs/ai-progress.md`, `docs/README.md` và trạng thái spec. Không có secret trong diff. `git diff --check` sạch.
- [ ] Hướng dẫn lên prod ghi đúng thứ tự: migration → dữ liệu điểm đến → thời gian di chuyển → seed lịch tham khảo. Không tự chạy trên prod.
