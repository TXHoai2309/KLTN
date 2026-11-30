# REF-05: Chi phí, gợi ý và lưu ý ở trang chi tiết chuyến đi gợi ý

Status: DONE (2026-11-30), trừ `next build` chưa kiểm được (xem Kết quả). Chưa commit.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 3, S5–S7 và S9.

## Phạm vi

- Khối "Chi phí ước tính" dùng lại hàm chi phí của chuyến AI: nhập số người 1–99, hiện trung bình mỗi người và tổng nhóm; mặc định ăn phổ thông, ngủ homestay, ghi rõ trong khối. Khách cũng đổi được số người.
- Gợi ý ăn trưa/tối và địa điểm nên ghé: gọi Google Places một lần cho mỗi phiên bản lịch, giữ 7 ngày ở máy chủ; hiện bằng thẻ gợi ý của chuyến AI, nhãn "gợi ý, chưa kiểm tra". Lỗi dịch vụ thì trang vẫn hiện lịch, không có gợi ý.
- Hàm chi phí dùng chung (S9): giới hạn số người 99; ô tô 1 xe cho mỗi 14 người cho cả xăng và thuê xe. Cập nhật test chi phí của chuyến AI.
- Lưu ý mùa, đèo khi tối, mặt trời luôn hiện; thời tiết chỉ khi người dùng chọn ngày đi thật trong khoảng có dự báo.

## Tiêu chí chấp nhận

- Khóa Google Places không lộ ra trình duyệt, log hay phản hồi.
- Mỗi lượt xem trang không gọi thêm Google Places khi bộ nhớ đệm còn hạn.
- Chi phí trung bình mỗi người thay đổi đúng khi đổi số người (có chia xe, chia phòng); 30 người đi ô tô tính 3 xe cho cả xăng và thuê.
- typecheck, test, `next build` và `git diff --check` đạt.

## Kết quả

- **S9, hàm chi phí dùng chung** (`tripsage-cost.ts`): `MAX_COST_TRAVELERS = 99`, `vehiclesForGroup()` (xe máy 2 người/xe, ô tô 1 xe 16 chỗ cho mỗi 14 người) dùng cho **cả xăng và thuê xe**; câu giả định ghi "1 xe 16 chỗ cho mỗi 14 người"; chip tiết kiệm "đổi sang xe máy" tính theo số ô tô. Nâng giới hạn 20 → 99 ở `costPartSchema`, công cụ ngân sách, ngữ cảnh chat, chặng tiếp cận và phần chi phí chia sẻ cho bạn đồng hành. Không đổi giới hạn tra vé máy bay/khách sạn (giới hạn của nhà cung cấp).
- **S5, chi phí ở trang chi tiết:** `reference-itinerary-cost.ts` gọi `computeTieredTripCost` với mức cố định (ăn phổ thông, homestay phòng riêng 2 người/phòng, xe của đoàn), ghi rõ trong khối. `planResult` trả `costBasis` (quãng đường đã định tuyến, kể cả chặng đi/về khi có nơi xuất phát; ngày đi/về; vé có giá). Khối "Chi phí ước tính" ở cột phải: ô số người 1–99 (cả khách), trung bình mỗi người, tổng nhóm và thẻ chi phí của chuyến AI. Giá xăng đọc Petrolimex ở server (chờ tối đa 3 giây), lỗi thì dùng giá tham khảo.
  - Quyết định không có trong spec: không tính thuê xe (đoàn đi xe của mình), vì spec chỉ nêu mức ăn và ngủ; ghi rõ trong khối.
- **S6, gợi ý Google Places:** `reference-itinerary-suggestions.ts` (server-only) dùng lại `activityAnchors`/`nearbyActivitySuggestions` của chuyến AI (địa điểm quanh từng điểm dừng, buổi chiều trống, ăn/dạo tối quanh nơi nghỉ) và thêm truy vấn quán ăn trưa quanh điểm rời sau 11:15. Kết quả lưu ở bảng mới `reference_itinerary_suggestion_cache` (migration `20261130150000`), mỗi lịch một dòng, theo phiên bản `updatedAt`, giữ 7 ngày; bảng riêng nên không làm đổi `updatedAt` của lịch. Lỗi Places: không lưu, thử lại sau 10 phút, trang vẫn hiện lịch. Lượt xem đầu chờ tối đa 6 giây, phần còn lại chạy nền rồi ghi cache. Hiện bằng hàng gợi ý của chuyến AI (`StopNearbyRow`, xuất từ `day-timeline.tsx`, thêm nhãn "Gần đây / Ăn trưa / Buổi chiều / Ăn tối"), có biểu tượng "Gợi ý, chưa kiểm tra".
- **S7, lưu ý:** `referenceAdvisories()` trả lưu ý ngoài mùa và đổ đèo sau hoàng hôn (cùng hàm `planningAdvisories` của chuyến đã lưu), giờ bình minh/hoàng hôn mỗi ngày và lưu ý điểm ngoài trời trước bình minh/sau hoàng hôn; luôn hiện theo ngày mẫu hoặc ngày người dùng chọn. Thời tiết (`TripWeatherPanel`) chỉ hiện khi người dùng chọn ngày đi nằm trong 16 ngày dự báo.
- **Kiểm tra:**
  - `tsc --noEmit` sạch. Vitest: `reference-itinerary-ref05` 6 test (lưu ý, chi phí theo số người, 30 người đi ô tô = 3 xe, cache Places), `tripsage-cost` thêm 4 test S9, `suggested-trips` thêm 1 test giao diện gợi ý/lưu ý.
  - Places thật trên Dev (script tạm gọi thẳng module): lịch "Cung đường Hạnh Phúc" lần đầu 19 lượt gọi Places, 21 gợi ý được lưu; lần hai 0 lượt gọi; khóa không có trong kết quả. HTML trang chi tiết không chứa khóa.
  - Trình duyệt (`localhost:3010`, 1440px và 390px, khách): khối chi phí, bình minh/hoàng hôn, lưu ý "trước bình minh" ở Mã Pì Lèng 05:24 hiện đúng; không tràn ngang.
  - `git diff --check` sạch.
- **Chưa kiểm được / tồn đọng:**
  - `next build` hết bộ nhớ ("paging file is too small") khi dev server đang chạy; chưa kiểm được.
  - Dev server đang chạy dùng Prisma client cũ (chưa có model cache) nên trang trên `localhost:3010` chưa hiện gợi ý; cần khởi động lại dev server. Phần hiển thị đã kiểm bằng test render.
  - Thời tiết và tính lại khi đổi ngày chỉ có khi đăng nhập: chưa thử trên trình duyệt.
  - Gợi ý có thể trùng tên gần giống điểm trong lịch (ví dụ "Phố cổ Phó Bảng"), cùng cách lọc của chuyến AI.
  - Điều khoản Google Maps Platform hạn chế lưu nội dung Places (ngoài place_id); lưu 7 ngày là quyết định S6, cần chủ dự án đối chiếu lại với điều khoản.
