# 19: Thẻ chặng xe khách có nhà xe gợi ý

**What to build:** Thẻ chặng tiếp cận có:
- taxi từ nơi xuất phát ra điểm đón gần nhất, cộng vào thời gian và chi phí;
- 2–3 nhà xe hợp đoàn (có trẻ nhỏ thì ưu tiên cabin đôi hoặc limousine), mỗi nhà xe có giờ, loại xe, giá tham khảo, điểm đón, nút Đặt vé, Gọi, Maps, kèm nhãn nguồn;
- 3 dòng "Chọn xe an toàn".

Thông tin từ web chỉ hiện dạng chữ, ghi "tham khảo, chưa kiểm chứng" kèm tên miền. Ứng dụng không đặt vé.

Spec: bước 7. ADR-61 §4–7. Thiết kế: artboard "3 · Ngày đến".

**Blocked by:** 10, 18

**Status:** todo

- [ ] Chọn nhà xe: danh bạ trước; thiếu thì dùng Google Places, mở rộng field mask (`websiteUri`, `nationalPhoneNumber`, `googleMapsUri`) chỉ cho luồng tìm dịch vụ, gắn nhãn "Từ Google Maps, chưa kiểm chứng".
- [ ] Điểm đón gần nơi xuất phát nhất; chặng taxi tính vào `accessLeg` và vào chi phí.
- [ ] Thông tin web: chỉ dạng chữ kèm tên miền, không thành nút.
- [ ] Link do giao diện dựng từ dữ liệu; AI không viết URL.
- [ ] Mục "Chọn xe an toàn" lấy từ tài liệu đã duyệt (ticket 15).
- [ ] Test: có danh bạ thì không gọi Places; không có danh bạ thì Places được gọi và gắn nhãn đúng; chặng taxi được cộng vào tổng.
