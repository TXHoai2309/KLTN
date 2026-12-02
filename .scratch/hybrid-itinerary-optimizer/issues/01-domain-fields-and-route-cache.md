# 01: Nạp tri thức miền & bộ đệm định tuyến theo lượt

**What to build:** Mở rộng dữ liệu ứng viên lập lịch với các thuộc tính miền đã có trong CSDL (`isMountainPass`, `bestMonths`) cùng bộ phân tích khung giờ đẹp từ văn bản biên tập `bestVisitTime` để lõi tối ưu có đủ đầu vào mà không ảnh hưởng Validator. Đồng thời bổ sung bộ bọc memoization định tuyến theo phạm vi một yêu cầu lập lịch nhằm lưu kết quả chặng đã xác minh (`VERIFIED`) xuyên suốt các vòng lập lịch và sửa lỗi, tránh gọi lặp dịch vụ định tuyến ngoài cho chặng không đổi.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Ứng viên lập lịch nạp đầy đủ `isMountainPass` và `bestMonths` từ CSDL, giữ tương thích ngược 100% với fixture kiểm thử không khai báo hai trường này.
- [ ] Chuỗi `bestVisitTime` biên tập (khung giờ tường minh hoặc từ khóa bình minh/săn mây/sáng/chiều/hoàng hôn) được phân tích thành khoảng phút ưu tiên mềm, trả `null` khi không nhận diện được.
- [ ] Bộ bọc memoization định tuyến chỉ cache kết quả `VERIFIED` theo cặp điểm và phương tiện trong phạm vi một lượt lập lịch, tuyệt đối không cache lỗi tạm thời (`TIMEOUT`/`UNAVAILABLE`).
- [ ] Vòng sửa quá giờ và luồng lập lịch hội thoại dùng chung bộ bọc memoization này nên không gọi lặp API định tuyến cho cùng một chặng đã xác minh.

