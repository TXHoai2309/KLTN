# 01: Tách khung giờ lập lịch thành một nguồn dùng chung

**What to build:** Bộ lập lịch, bộ cân ngày, bộ sửa quá giờ và Validator đều lấy giờ bắt đầu/kết thúc của một ngày từ cùng một hàm, thay vì đọc thẳng hằng số khung 08:00–18:00 ở nhiều chỗ. Hành vi người dùng thấy **không đổi**. Đây là bước dọn đường cho ticket 02.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Một hàm duy nhất trả về khung giờ của một ngày theo yêu cầu chuyến. Mặc định 08:00–18:00, `RELAXED` kết thúc 17:00, `dayRhythm.dayEndMinute` và giờ bắt đầu Ngày 1 (ADR-60) giữ đúng như hiện tại.
- [ ] Không còn nơi nào ngoài hàm đó đọc trực tiếp hằng số khung giờ.
- [ ] Toàn bộ test hiện có của bộ lập lịch, Validator và hồi quy ADR-55/ADR-60 vẫn qua, không phải sửa kết quả mong đợi.
- [ ] `tsc --noEmit` sạch.
