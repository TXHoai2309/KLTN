# Sửa tay trong planner + giới hạn giờ lái — thiết kế (Bước 1)

Ngày: 2026-12-02. Nhánh: `feat/deterministic-planner-cost`. Chủ dự án đã duyệt kế hoạch và ngưỡng giờ lái.

## Mục đích
Trước khi lưu chuyến tạo bằng "Tự xếp lịch", người đi tự chỉnh lịch; mỗi thay đổi được kiểm tra lại bằng Constraint Validator
(tất định, không AI) và lỗi hiện ngay tại điểm/chặng kèm lý do và gợi ý sửa.

## Quyết định
1. **Giới hạn giờ lái** (ngưỡng đã duyệt), hàm thuần `drivingLimitChecks` trong `modules/trip-validation/driving-limits.ts`:
   - Xe máy: tổng giờ lái/ngày > 6 giờ → lưu ý; > 8 giờ → vi phạm (chặn lưu).
   - Ô tô: > 8 giờ → lưu ý; > 10 giờ → vi phạm.
   - Chặng lái chạm khung 22:00–05:00: xe máy → vi phạm; ô tô → lưu ý.
   - Chặng thiếu thời lượng → không cộng, ngày đó ghi "chưa đủ dữ liệu" (không tính là đạt).
   - Vi phạm được gộp vào nhóm "Thời gian di chuyển" (`reasonCode` `DAILY_DRIVING_LIMIT`, `NIGHT_DRIVING`) qua `mergeJourneyValidation`;
     lưu ý vào `advisories`. Không thêm nhóm thứ 5 để không đổi contract 4 nhóm dùng chung (chat, sửa chuyến, dữ liệu đã lưu).
   - Gắn vào `freshJourneyValidation` và `revalidateJourneySnapshot` (`journey-save-validation.ts`): áp dụng cho xem trước,
     lưu chuyến mới và sửa chặng đi/về. Sửa chuyến đã lưu qua `evaluateEditJourney` chưa gắn — để lại, ghi trong báo cáo.
2. **Xem trước bản nháp**: `POST /api/trips/validate` trả thêm `legs` (từ `journeyPlan`: ngày, giờ bắt đầu/kết thúc, phút lái, km,
   điểm đi/đến) và `totals`. Không thêm endpoint mới; giữ trường `validation` như cũ.
3. **Sửa tay**: dùng lại hàm thuần của trang sửa chuyến (`edit-session.ts`: thêm, xóa, lên/xuống, chuyển ngày, đổi giờ, đổi thời
   lượng) và `edit-workspace-state.ts` (hoàn tác/làm lại). Chuyển `TripProposal` ⇄ `EditCandidate` bằng hai hàm thuần.
   Giờ đi/về sửa qua `journey.departureMinute` / `journey.returnDepartureMinute`.
4. **Không tự đổi giờ người dùng chỉnh**: mọi visit người dùng đã đổi giờ/thời lượng được đánh dấu khóa. Nút "Tối ưu lại giờ" chạy
   `autoFixItinerarySchedule` với `lockedVisitIds`, hiện danh sách thay đổi để xem trước, chỉ áp dụng khi bấm, và hoàn tác được.
5. **Lưu**: bản đã sửa được lưu bằng `submitTripSave` như cũ; nút lưu chỉ bật theo `manualSaveReadiness` trên kết quả xem trước
   mới nhất (thiếu dữ liệu không tính là đạt). Máy chủ vẫn kiểm tra lại.
6. **Chi phí trong Bước 1**: sau mỗi thay đổi hiện lại tổng km và giờ lái từ `legs`. Chi phí đầy đủ theo khoản thuộc Bước 3.

## Cảnh báo hiển thị
- Tại điểm/chặng: lấy finding có `affectedVisitId`/`fromVisitId`/`toVisitId` trùng điểm, hiện thông điệp và gợi ý.
- Gợi ý theo `reasonCode` (bảng cố định): thiếu giờ di chuyển → "Lùi giờ bắt đầu điểm sau hoặc bớt thời lượng điểm trước";
  giờ đóng cửa → "Đổi giờ hoặc chuyển ngày"; `DAILY_DRIVING_LIMIT` → "Thêm ngày, bớt điểm hoặc chuyển điểm sang ngày khác";
  `NIGHT_DRIVING` → "Khởi hành sau 05:00 hoặc về trước 22:00".

## Test (viết trước)
- `drivingLimitChecks`: xe máy 03:00 + 9 giờ → vi phạm cả `DAILY_DRIVING_LIMIT` và `NIGHT_DRIVING`; xe máy 7 giờ ban ngày → lưu ý;
  ô tô 9 giờ → lưu ý; ô tô 11 giờ → vi phạm; ô tô chạy đêm → lưu ý; chặng thiếu thời lượng → chưa đủ dữ liệu.
- Chuyển đổi proposal ⇄ candidate giữ nguyên dữ liệu (round-trip).
- Khóa giờ: `lockedVisitIdsAfterEdit` thêm visit khi đổi giờ/thời lượng; tối ưu không đổi giờ visit đã khóa.
- Gợi ý sửa theo `reasonCode`.
