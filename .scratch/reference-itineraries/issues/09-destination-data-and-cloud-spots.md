# 09: Chuẩn hóa dữ liệu điểm đến và thêm điểm săn mây (Dev)

**What to build:** Dữ liệu điểm đến trên DB Dev khớp với nguồn trong file xác minh `docs/analysis/19-destination-data-verification-2026-11-30.md`. Các điểm có tháng đẹp và cờ đường đèo. Có thêm các điểm ngắm mây hoặc bình minh có nguồn báo chí, mở từ sớm. Điểm mới hiển thị ngay, theo quyết định của chủ dự án (Q21).

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] Sửa theo file 19:
  - tọa độ Phố cổ Phố Bảng;
  - giờ họp chợ Mèo Vạc từ 04:00–05:00;
  - giờ và thời lượng ở chợ có nguồn;
  - giá vé có nguồn kèm bằng chứng: Lùng Khúy, Lũng Cú, Dinh họ Vương, Nhà của Pao.
- [ ] Giá trị chưa có nguồn giữ như hiện tại và ghi rõ là ước lượng. Không đặt số mới khi không có nguồn.
- [ ] Điền tháng đẹp cho các điểm có nguồn. Bật cờ đèo cho Mã Pì Lèng, Thẩm Mã, Chín Khoanh, Bắc Sum.
- [ ] Thêm hoặc đánh dấu điểm săn mây có nguồn (ví dụ Chiêu Lầu Thi, Mã Pì Lèng, Lũng Cú). Tọa độ lấy từ OSM/Wikidata, `locationVerified=false`.
- [ ] Mọi thay đổi nằm trong một file SQL hoặc script chạy lại được. Chạy trên Dev trước. Có ghi bước để chủ dự án đưa lên prod.
- [ ] Nạp lại thời gian di chuyển cho các điểm mới trên Dev.
