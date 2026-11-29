# 15: Tab Tư vấn

**What to build:** Panel có tab "Tư vấn" với các mục sinh theo ngữ cảnh:

| Tín hiệu | Mục |
|---|---|
| Mỗi mong muốn khách nói | 1 mục riêng |
| Có trẻ nhỏ hoặc người già | Chuẩn bị |
| Có thuê xe | Đặt xe và chỗ ở |
| Luôn có | Ăn uống |
| Mùa lạnh hoặc mùa mưa | Lưu ý thời tiết |
| Ngân sách sát trần | Mẹo tiết kiệm |

Mỗi mục gồm lựa chọn có xếp hạng, lý do hợp đoàn, điều nên tránh, mức chắc chắn. Đầu tab là phần đánh giá bằng chỉ số thật và mục "Mình chủ động không đưa vào". Checklist tick được, lưu cùng chuyến.

Spec: bước 5. Thiết kế: artboard "4 · Tab Tư vấn".

**Blocked by:** 13, 14

**Status:** todo

- [ ] Bộ sinh danh sách mục từ hồ sơ, mong muốn, phương tiện, mùa, ngân sách (hàm thuần, có test).
- [ ] Chỉ số server tính: giờ lái dài nhất, số ngày tới chỗ ngủ trước khi tối, số lần đổi chỗ ngủ, số mong muốn đáp ứng, phần trăm ngân sách, khả năng săn mây.
- [ ] Nguồn: thông tin địa điểm lấy từ dữ liệu điểm hoặc tài liệu đã duyệt; lời khuyên chung gắn nhãn "Kiến thức chung".
- [ ] Bổ sung tài liệu RAG: ăn uống và an toàn cho trẻ em, người già; cảnh báo lừa đảo khi du lịch. Admin duyệt.
- [ ] Checklist lưu cùng chuyến (theo cơ chế pinned items hoặc trường riêng; cần migration thì dùng Prisma).
- [ ] UI theo canvas; checkbox là `<input>` thật có nhãn; trạng thái có chữ và biểu tượng.
- [ ] Test: hồ sơ gia đình có bé thì có mục Chuẩn bị và Ăn uống cho bé; nhóm phượt xe máy thì không có mục Chuẩn bị cho bé.
