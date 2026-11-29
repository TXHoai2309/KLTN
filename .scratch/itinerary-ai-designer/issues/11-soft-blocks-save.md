# 11: Gợi ý mềm lưu được cùng chuyến

**What to build:** Khối ngoài danh mục (quán ăn, cà phê, điểm ngắm từ Google Maps, nghỉ trưa trên xe, dạo phố tối) hiển thị trong lịch, được lưu cùng chuyến và mở lại được, nhưng không tính vào bước kiểm tra. Bỏ luật "lịch có địa điểm ngoài danh mục thì không lưu được".

Spec: bước 3. ADR-59 §5.

**Blocked by:** 09

**Status:** todo

- [ ] Kiểu khối mềm trong hợp đồng lịch và khi lưu (adapter lưu chuyến, schema hiển thị chuyến đã lưu). Nếu cần cột mới thì dùng Prisma migration.
- [ ] Validator bỏ qua khối mềm khi kiểm, nhưng thời gian của khối mềm vẫn được tính vào giờ trong ngày.
- [ ] Trang chuyến đã lưu hiển thị khối mềm với nhãn "Gợi ý" và nguồn.
- [ ] Idempotency khi lưu: khối mềm nằm trong chữ ký lưu một cách tất định.
- [ ] Test: lưu lịch có 3 khối mềm → `SUCCESS`, mở lại đủ khối; Validator không đổi kết quả vì khối mềm.
