# 12: Dữ liệu điểm: ưu tiên, nhãn, khung giờ đẹp

**What to build:** Mỗi điểm đến có mức ưu tiên, nhãn trải nghiệm (săn mây, đi thuyền, leo dốc, nhiều bậc thang, chợ phiên, làng nghề, ngắm ven đường, đỗ xe sát đường…), mức vận động và khung giờ đẹp. Admin điền bằng công cụ AI soạn nội dung đã có rồi duyệt. Bỏ danh sách tên điểm "nổi bật" viết cứng trong code.

Spec: bước 4. ADR-59 §6, ADR-60 §3.

**Blocked by:** 01

**Status:** todo

- [ ] Prisma migration cho `destination`: `priority SMALLINT`, `experienceTags TEXT[]`, `effortLevel`, `visitWindows`. Có giá trị mặc định an toàn (không có nhãn thì là thiếu dữ liệu, không coi là đạt).
- [ ] Form admin điểm đến có trường mới; luồng `editorial/propose` đề xuất giá trị từ `bestVisitTime`, `visitNotes`, mô tả; admin duyệt mới lưu.
- [ ] Thay `FEATURED_NAMES` (`planner-candidates.ts:84`) bằng `priority`.
- [ ] Phiên chợ theo thứ trong tuần dùng `OpeningDay` có sẵn; kiểm Chợ phiên Đồng Văn, Chợ phiên Mèo Vạc.
- [ ] Đề xuất dữ liệu cho 31 điểm công khai, chờ admin duyệt (người dùng làm). Script nhập idempotent: chạy DEV trước, PROD chạy riêng sau khi duyệt.
- [ ] Kiểm trạng thái migration; test đọc và ghi trường mới.
