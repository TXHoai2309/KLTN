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

**Status:** done (chờ người dùng duyệt tài liệu RAG)

- [x] Bộ sinh danh sách mục từ hồ sơ, mong muốn, phương tiện, mùa, ngân sách (hàm thuần, có test).
- [x] Chỉ số server tính: giờ lái dài nhất, số ngày tới chỗ ngủ trước khi tối, số lần đổi chỗ ngủ, số mong muốn đáp ứng, phần trăm ngân sách, khả năng săn mây.
- [x] Nguồn: thông tin địa điểm lấy từ dữ liệu điểm hoặc tài liệu đã duyệt; lời khuyên chung gắn nhãn "Kiến thức chung".
- [ ] Bổ sung tài liệu RAG: ăn uống và an toàn cho trẻ em, người già; cảnh báo lừa đảo khi du lịch. Admin duyệt.
- [x] Checklist lưu cùng chuyến (theo cơ chế pinned items hoặc trường riêng; cần migration thì dùng Prisma).
- [x] UI theo canvas; checkbox là `<input>` thật có nhãn; trạng thái có chữ và biểu tượng.
- [x] Test: hồ sơ gia đình có bé thì có mục Chuẩn bị và Ăn uống cho bé; nhóm phượt xe máy thì không có mục Chuẩn bị cho bé.

## Ghi chú hoàn thành

- Không phải bug: chưa có phần tư vấn theo nhu cầu (báo cáo 19 §3.6, E13).
- Đã đổi:
  - `tripsage-advice.ts` (mới, thuần, client dùng được): `buildAdviceSections` sinh mục theo ngữ cảnh: mỗi mong muốn một mục (điểm/khối trong lịch đáp ứng, điều nên tránh, mức chắc chắn; săn mây kèm khả năng theo lịch mùa), Chuẩn bị (có trẻ nhỏ, người già hoặc say xe), Đặt xe và chỗ ở (có thuê xe), Ăn uống (luôn có, có lưu ý cho trẻ), Lưu ý thời tiết (tháng 11–2 lạnh, 5–9 mưa), Mẹo tiết kiệm (đã dùng ≥ 85% trần). Mỗi mục có nguồn "Dữ liệu điểm" hoặc "Kiến thức chung". `planMetrics` chuyển vào đây (giờ lái dài nhất, số ngày tới chỗ ngủ trước khi tối, số lần đổi chỗ ngủ, mong muốn đáp ứng) và `buildChecklist`.
  - `planner-contract.ts` + `tripsage-chat-tools.ts`: `PlannerResult.excluded` (điểm nổi bật không đưa vào kèm lý do) cho mục "Mình chủ động không đưa vào".
  - `trip-pin-contract.ts`: loại ghim `PREP` (checklist, chỉ chủ chuyến thấy, không chia sẻ cho bạn đồng hành).
  - `tripsage-advice-tab.tsx` (mới) + panel (tab `role="tab"` "Tư vấn") + CSS: phần "Lịch hợp với đoàn đến đâu" (số liệu thật, ghi rõ không phải điểm tự chấm, thêm % ngân sách), các mục, checklist bằng `<input type="checkbox">` có `<label>`, mức chắc chắn có chữ và biểu tượng. Chat client giữ trạng thái checklist và đưa vào `pinnedItems` khi Lưu.
  - Nháp tài liệu RAG: `docs/rag-drafts/an-uong-va-an-toan-tre-em-nguoi-gia-ha-giang.md`, `docs/rag-drafts/canh-bao-lua-dao-va-chon-xe-an-toan.md` (gồm 3 dòng "Chọn xe an toàn" cho ticket 19).
- Chờ người dùng: admin duyệt 2 tài liệu nháp rồi tải lên `/admin/rag` để trợ lý dùng được. Trước khi duyệt, tab Tư vấn chỉ dùng lời khuyên gắn nhãn "Kiến thức chung".
- Chưa làm: trang chuyến đã lưu chưa hiển thị checklist (đã lưu trong ghim `PREP`); checklist sau khi đã lưu chuyến không tự cập nhật lên server.
- Test `tripsage-advice.vitest.test.ts` (3): gia đình có bé có mục Chuẩn bị, Đặt xe và chỗ ở, Ăn uống có lưu ý trẻ nhỏ, Thời tiết, Săn mây; nhóm phượt xe máy không có mục Chuẩn bị cho bé; tab hiện số liệu, checkbox thật có nhãn, nhãn "Kiến thức chung", mục "Mình chủ động không đưa vào"; ghim `PREP` hợp lệ và không chia sẻ. Cập nhật danh sách module client được phép (`tripsage-advice.ts`, thuần).
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat src/modules/trip-save src/app/trips src/modules/trip-read`: 870 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
