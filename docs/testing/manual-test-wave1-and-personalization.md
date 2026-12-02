# Checklist Test Tay Thực Chiến — Đợt 1 (Hybrid Optimizer, PostGIS, In-Trip DP) & Bản Cập Nhật Nghỉ Trưa / Nhịp Độ / Sở Thích

**Môi trường:** Local (`http://localhost:3000` hoặc cổng đang chạy) + **Neon Development DB** (`PostGIS` đã kích hoạt, `45/45` điểm đến có cột `location` + `GIST` index).  
**Cập nhật:** 2026-12-02

---

## Bước 0 — Chuẩn bị & Mở log theo dõi

1. Mở terminal tại thư mục gốc `d:\Khoa_luan_tot_nghiep\KLTN` và chạy:
   ```powershell
   npm run dev
   ```
2. Giữ cửa sổ terminal mở song song để theo dõi log:
   - Mỗi lần tối ưu chạy (cả **Chat** lẫn **Form**), server in 1 dòng JSON bắt đầu bằng:
     ```text
     [hybrid-optimizer] {"surface":"chat","mode":"v2","initialScore":...,"finalScore":...,"dpStatesEvaluated":...,"dpCacheHits":...,"movesAccepted":{...},"spatialSource":"POSTGIS",...,"elapsedMs":...}
     ```
3. Mở thêm **DevTools → tab Console** trên trình duyệt để soi cảnh báo React (đảm bảo **không** còn `Maximum update depth exceeded`).

- [ ] App khởi động bình thường, đăng nhập tài khoản user (và chuẩn bị sẵn tài khoản admin nếu muốn soi `/admin/assistant-traces`).

---

## Luồng 1 — Chat lập lịch (`/assistant`), Nghỉ trưa & Hồi quy bug cũ

### Case 1A — Lập lịch 3N2Đ kinh điển & kiểm tra không còn "Nghỉ trưa muộn 16:45"
1. Mở `/assistant`, bấm **Đoạn chat mới**.
2. Gửi câu:
   > `Mình muốn đi Hà Giang 3 ngày 2 đêm bằng xe máy từ Hà Nội vào thứ 7 tuần này, 2 người, nhất định phải đi Đèo Mã Pì Lèng và Cột cờ Lũng Cú.`
3. **Kiểm tra:**
   - [ ] Bản lịch `v1` sinh ra đủ 3 ngày, có cả **Đèo Mã Pì Lèng** và **Cột cờ Lũng Cú**, trạng thái **Kiểm tra 5/5**.
   - [ ] Mở tab **Ngày 2**: khối **Nghỉ trưa** nằm ở khung trưa hợp lý giữa các điểm dừng (KHÔNG còn bị đẩy xuống `16:45 – 17:45 · Nghỉ trưa muộn` ở tận cuối ngày).
   - [ ] Nếu có điểm nào được rút gọn nhẹ thời lượng (ví dụ Phố cổ Đồng Văn `120p → 75p`), AI giải thích rõ ràng và lịch vẫn đạt **5/5** + bật nút **Lưu chuyến**.
   - [ ] Terminal in log `[hybrid-optimizer]` với `mode: "v2"`, `violationsAfter: 0`.
   - [ ] DevTools Console **không có** lỗi `Maximum update depth exceeded`.

---

### Case 1B — Dịch giờ nghỉ trưa theo điểm dừng (xét ràng buộc mở cửa & sắp lại lịch)
1. Tiếp tục trong cuộc chat ở Case 1A (hoặc bất kỳ lịch nào có Ngày 2 gồm 3 điểm như Dốc Thẩm Mã → Phố cổ Đồng Văn → Cột cờ Lũng Cú).
2. Gửi câu:
   > `Ngày 2 ăn trưa sau Dốc Thẩm Mã nhé`
   *(Hoặc thử thêm dạng mốc giờ: `Ngày 2 cho mình ăn trưa khoảng 11h30`)*
3. **Kiểm tra:**
   - [ ] AI **KHÔNG** trả lời *"chưa thể đặt riêng giờ ăn trưa"* hay *"giờ trên timeline chưa đổi"*.
   - [ ] Timeline **Ngày 2** thực sự cập nhật: khối **Nghỉ trưa (60 phút)** nằm ngay **sau Dốc Thẩm Mã** (kèm ghi chú *"Nghỉ trưa sớm theo yêu cầu"* nếu trước 11:15).
   - [ ] Các điểm phía sau (**Phố cổ Đồng Văn**, **Cột cờ Lũng Cú**) tự động lùi giờ & kiểm tra lại giờ đóng cửa `17:00`:
     - Nếu đủ giờ bằng cách co nhẹ thời lượng (vd Phố cổ Đồng Văn rút nhẹ trong `[60p, 120p]`): giữ đủ cả 3 điểm, không điểm nào vượt `17:00`, AI nêu rõ đã rút gọn điểm nào từ mấy phút xuống mấy phút.
     - Vẫn đạt **Kiểm tra 5/5** và bấm **Lưu chuyến** thành công (không bị lỗi ở bước Save re-validation).

---

### Case 1C — Gợi ý thêm điểm Khám phá thuận đường (PostGIS) & thêm điểm không dồn/không đứt luồng
1. Mở 1 cuộc chat mới (hoặc dùng lịch đang có), hỏi thêm điểm vào ngày đang còn trống (ví dụ Ngày 1):
   > `Ngày 1 đang còn nhiều thời gian, gợi ý thêm điểm tham quan gần điểm đang có trong ngày 1 giúp mình`
2. **Kiểm tra:**
   - [ ] AI ưu tiên gợi ý 2–4 **điểm đến lớn trong danh mục Khám phá** (có nêu khoảng cách / thuận đường, mở cửa đúng thứ; không lấy nhầm quán cà phê / điểm Google Maps làm nút thêm điểm chính).
   - [ ] Các chip trả lời nhanh có dạng `Thêm <tên điểm Khám phá> vào ngày 1`.
3. Bấm chọn 1 chip (ví dụ `Thêm thôn Tha vào ngày 1`).
4. **Kiểm tra:**
   - [ ] Điểm mới được thêm vào lịch đúng ngày, kiểm tra lại giờ & đường đi.
   - [ ] AI **trả lời hoàn chỉnh** sau khi tạo bản lịch mới (không bị đứt luồng/im lặng giữa chừng).
   - [ ] Không xảy ra lỗi dồn quá tải 6 điểm vào 1 ngày trong khi ngày khác trống `0 điểm`.

---

### Case 1D — Chọn chỗ ở, giữ ổn định UI khi stream & khôi phục sau F5
1. Ở panel lịch bên phải, tại mục **Nhận phòng / Gợi ý chỗ nghỉ** của Đêm 1, bấm **Chọn** một homestay bất kỳ.
2. **Kiểm tra:**
   - [ ] Giao diện chuyển sang trạng thái **Chỗ nghỉ đã chọn (Đêm 1): <Tên homestay>**.
3. Nhấn **F5** tải lại trang.
4. **Kiểm tra:**
   - [ ] Chỗ nghỉ đã chọn ở Đêm 1 vẫn còn nguyên.
   - [ ] Gửi thêm 1 câu sửa lịch trong cùng cuộc chat → stream mượt, không bị nhảy trắng màn hình hay lỗi `Maximum update depth exceeded`.

---

### Case 1E — Soi Trace phía Admin (`/admin/assistant-traces`)
1. Mở `/admin/assistant-traces` (bằng tài khoản admin).
2. Chọn bản ghi cuộc chat vừa chạy ở Case 1A–1B.
3. **Kiểm tra:**
   - [ ] Thấy tool call `recordTripInfo` ghi `dayWindows` có `lunchAfterDestinationId` (đã giải mã ra ID chuẩn trong DB) hoặc `lunchStartMinute`.
   - [ ] Thấy kết quả `proposeItinerary` có `optimizationTrace`, `lunchByDay`, `dayScheduleSummary`, `timingBasis`, và `trimmedVisits` (nếu có co thời lượng) / `uncheckedReasons` (nếu có mục `INSUFFICIENT_DATA`).
   - [ ] Nếu có bước tìm điểm gần/thay thế, `spatialSource` hiển thị `"POSTGIS"`.

---

### Case 1F — Kiểm tra giải trình 5W1H & tính trung thực khi hỏi ngược
1. Trên một lịch vừa lập ở Case 1A/1B (hoặc 1 lịch có mục kiểm tra `4/5` như khi thêm điểm Google Maps / thiếu dữ liệu), lần lượt hỏi ngược AI các câu sau:
   - **Hỏi cách tính thời gian lái xe (How / Why):**
     > `Sao chặng ngày 1 tính ra nhiều giờ lái thế? Hệ thống tính kiểu gì mà giờ đến trên lịch lại chênh với số giờ lái ở tiêu đề?`
   - **Hỏi lý do chọn / rút giờ / xếp mốc giờ (What / Why / When / Where):**
     > `Vì sao ngày 2 lại sắp thứ tự như vậy, ở mỗi điểm bao lâu và sao lại rút thời gian ở Phố cổ Đồng Văn?`
   - **Hỏi khi kiểm tra chưa đạt 5/5 (Why — `INSUFFICIENT_DATA` / `VIOLATION`):**
     > `Vì sao mục kiểm tra chỉ đạt 4/5 thế? Thiếu gì và có lưu được không?`
2. **Kiểm tra:**
   - [ ] AI trả lời đúng căn cứ hệ thống: nêu trần tốc độ trung bình an toàn (`40 km/h` xe máy / `50 km/h` ô tô), nghỉ dọc đường (`15 phút` mỗi `2 giờ` lái, hoặc `10 phút` khi nới lịch) và thời gian dừng chụp ảnh giải thích rõ chênh lệch giữa tiêu đề *"lái xe"* thuần và giờ đến thực tế trên timeline.
   - [ ] AI nêu đúng giờ đến/rời, thời lượng thực tế (`dayScheduleSummary`), điểm bị rút giờ (`trimmedVisits`) và lý do chọn/đổi điểm (giờ mở cửa, khoảng cách/thuận đường, sở thích Khám phá) mà **không bịa số** hay tự đoán.
   - [ ] Khi hỏi vì sao kiểm tra chỉ đạt `4/5` (hoặc chưa đạt), AI nêu chính xác mục nào thiếu dữ liệu/vi phạm từ `uncheckedReasons` / `problems` và nói trung thực có lưu được hay không, kèm hướng xử lý tiếp theo — **không** nói thuật ngữ kỹ thuật nội bộ (tên hàm/mã code).

---

## Luồng 2 — Cá nhân hóa mềm: Sở thích Khám phá (`interests`) & Nhịp độ (`pace`)

### Case 2A — Lập lịch theo Sở thích trên Chat (đồng bộ 5 nhóm trang Khám phá)
1. Mở đoạn chat mới tại `/assistant`.
2. Gửi câu:
   > `Lập lịch đi Hà Giang 3 ngày từ Hà Nội bằng xe máy cuối tuần này, 2 người, mình rất thích bản làng dân tộc`
3. **Kiểm tra:**
   - [ ] Các điểm chính trong lịch ưu tiên rõ rệt các điểm gắn tag **Bản làng dân tộc** trên trang Khám phá (ví dụ: Làng du lịch cộng đồng thôn Tha, Làng văn hóa Nậm Đăm, Làng Lô Lô Chải, Làng văn hóa Lũng Cẩm, Pả Vi…).
   - [ ] Nếu có điểm nổi bật / thuận đường nằm ngoài nhóm *Bản làng dân tộc* được bổ sung để đủ lịch 3 ngày, lịch **không bị trống ngày** và AI **giải thích tự nhiên** điểm nào khớp sở thích, điểm nào được bổ sung thêm vì thuận tuyến/điểm nhấn.
   - [ ] Trong `/admin/assistant-traces`, kết quả `listDestinations` có `matchesInterests: true` ở top đầu và `proposeItinerary` có trường `interestAlignment`.

---

### Case 2B — Thử đổi Nhịp độ (`RELAXED` vs `PACKED`) & phản ứng mềm khi lịch chật
1. Tiếp tục cuộc chat (hoặc mở chat mới có lịch 3 ngày), nhắn:
   > `Lịch hơi dày, đổi sang đi thư thả ít điểm mà ở lâu hơn nhé`
2. **Kiểm tra:**
   - [ ] AI ghi `pace: "RELAXED"` qua `recordTripInfo` và lập lại lịch.
   - [ ] Các ngày kết thúc sớm hơn (quanh `~17:00`), dừng chụp ảnh/nghỉ dọc đường thoải mái hơn, **không cố nhồi thêm điểm phụ** vào buổi chiều.
   - [ ] Thử yêu cầu dịch giờ trưa trên một ngày đang nhiều điểm ở chế độ **Thư thả**: hệ thống ưu tiên dời bớt điểm sang ngày còn rảnh để giữ trọn thời lượng trải nghiệm thay vì vội cắt giờ tham quan.
3. Thử hỏi ngược lại:
   > `Đổi sang đi nhiều trải nghiệm, giữ nhiều điểm hơn nhé`
   - [ ] AI ghi `pace: "PACKED"`, các ngày tận dụng thời gian đến `~18:00`, khi ngày chật ưu tiên co nhẹ thời lượng để giữ đủ điểm.

---

### Case 2C — Co thời gian linh hoạt (ngắn hơn mức gợi ý) vẫn lưu được kèm cảnh báo
1. Trong một lịch đang có 3 điểm trong 1 ngày (ví dụ Ngày 2), thử ép điều kiện chật (như ăn trưa dài 90–120 phút hoặc rút ngắn thời gian ở 1 điểm):
   > `Ngày 2 mình muốn nghỉ trưa 90 phút sau Dốc Thẩm Mã nhưng vẫn giữ đủ các điểm trong ngày`
2. **Kiểm tra:**
   - [ ] Hệ thống tự co nhẹ thời gian tham quan của điểm có khoảng co rộng nhất (hoặc co mềm có kiểm soát nếu rất chật).
   - [ ] AI nêu **cảnh báo rõ ràng** điểm nào bị rút gọn xuống còn bao nhiêu phút (và báo rõ nếu ngắn hơn mức khuyến nghị tối thiểu).
   - [ ] Lịch **vẫn đạt 5/5** và bấm nút **Lưu chuyến** ở góc phải **lưu thành công** (chuyển sang `/trips/[id]`).

---

## Luồng 3 — Lập lịch từ Form (`/trips/new`) & Chuyển sang Trợ lý AI

### Case 3A — Form `/trips/new` với Sở thích & Nhịp độ
1. Mở `/trips/new`.
2. Nhập đầy đủ: điểm xuất phát (`Hà Nội`), ngày đi (Thứ 7 gần nhất), số ngày (`3` hoặc `4` ngày), phương tiện (`Xe máy`).
3. Chọn **Sở thích tại Hà Giang**: tick `Bản làng dân tộc` và `Thư giãn` (đối chiếu đúng 5 nút như trang `/explore`).
4. Chọn **Nhịp độ**: thử trước với `Thư thả (RELAXED)`, sau đó thử lại với `Nhiều trải nghiệm (PACKED)`.
5. Bấm **Tạo hành trình đề xuất**.
6. **Kiểm tra:**
   - [ ] Terminal in `[hybrid-optimizer]` với `"surface":"form","mode":"v2"`.
   - [ ] Bản đề xuất ưu tiên các điểm thuộc nhóm `Bản làng dân tộc` / `Thư giãn` (nhưng vẫn tự bổ sung điểm nổi bật/thuận đường nếu thiếu).
   - [ ] Ở `Thư thả`, lịch thoáng hơn và kết thúc sớm hơn `Nhiều trải nghiệm`.
   - [ ] Bấm **Lưu chuyến đi** thành công, mở trang chi tiết `/trips/[id]` thấy đủ điểm & giờ.

---

## Luồng 4 — Chế độ đang đi (In-Trip Replan tại `/trips/[id]/in-trip`)

1. Mở một chuyến đi đã lưu ở Luồng 1 hoặc Luồng 3, bấm vào **Chế độ đang đi** (`/trips/[id]/in-trip`).

### Case 4A — Trễ giờ / Đổi giờ (Stage 1 Bitmask DP giữ nguyên điểm đã đi)
1. Đánh dấu điểm #1 của ngày là **Đã tham quan** (`Elapsed visit`).
2. Báo trễ giờ / đổi giờ bắt đầu điểm tiếp theo (`CHANGE_TIME`, ví dụ trễ thêm 60 phút) và bấm **Sắp xếp lại lịch trình**.
3. **Kiểm tra:**
   - [ ] Điểm đã đi (`Elapsed visit`) **không bị thay đổi giờ hay bị xóa**.
   - [ ] Các điểm còn lại trong ngày được Stage 1 Bitmask DP tối ưu lại thứ tự & giờ đến hợp lệ theo giờ mở cửa.

### Case 4B — Có điểm kết thúc bắt buộc (`mandatoryEndpoint`) bị quá hạn → `dpDropOptions`
1. Thiết lập 1 điểm cuối bắt buộc có mốc giờ chặt (hoặc báo trễ sâu sao cho không thể đi hết toàn bộ các điểm còn lại kịp hạn).
2. Bấm **Sắp xếp lại**.
3. **Kiểm tra:**
   - [ ] Hệ thống **KHÔNG tự ý xóa** điểm của người dùng.
   - [ ] API trả về các phương án gợi ý tập con tối ưu (`dpDropOptions` — kiểm tra trong Network response `/api/trips/.../replan` và thông báo trên màn hình) để người dùng tự quyết định bỏ điểm nào.

### Case 4C — Tìm điểm thay thế gần vị trí hiện tại (PostGIS KNN)
1. Bấm tìm/đổi sang điểm đến thay thế gần đó trong ngày.
2. **Kiểm tra:**
   - [ ] Danh sách điểm thay thế xếp theo khoảng cách thực tế gần nhất (PostGIS WGS84) và chỉ gợi ý điểm mở cửa hợp lệ.

---

## Luồng 5 — Kiểm tra Ràng buộc cứng, Fail-Closed & Bảo mật

### Case 5A — Điểm đóng cửa theo thứ trong tuần
1. Trên `/assistant`, thử ép 1 điểm chỉ mở **Chủ Nhật** (vd chợ phiên Đồng Văn / Mèo Vạc nếu DB cấu hình đóng các ngày thường) vào **Thứ Sáu** và khóa ngày đó.
2. **Kiểm tra:**
   - [ ] Nếu không khóa ngày: optimizer tự dời điểm đó sang đúng ngày mở cửa (Chủ Nhật) hoặc đổi điểm thay thế phù hợp.
   - [ ] Nếu khóa cứng vào ngày đóng cửa: Constraint Validator báo **VIOLATION (`CLOSED`)**, **không** giả vờ PASS và **chặn Lưu chuyến**.

### Case 5B — Địa điểm ngoài danh mục (Google Maps)
1. Nhắn yêu cầu thêm đích danh 1 quán/điểm ngoài danh mục (từ Google Places) vào lịch trình.
2. **Kiểm tra:**
   - [ ] Lịch vẫn hiển thị điểm đó với nhãn **chưa kiểm tra / ngoài danh mục** (`INSUFFICIENT_DATA`), AI nhắc rõ chưa lưu chính thức được khi còn điểm chưa kiểm tra.

### Case 5C — Kiểm tra bảo mật & không rò rỉ khóa
1. Mở DevTools → **Network** & **Console**, soi response của `/api/ai/chat`, `/api/trips/...` và bundle JS.
2. **Kiểm tra:**
   - [ ] Tuyệt đối không thấy giá trị `OPENAI_API_KEY`, `STADIA_MAPS_API_KEY` hay `DATABASE_URL` xuất hiện ở browser, response hay console.

---

## Ghi chú báo lỗi nhanh (nếu gặp ca bất thường khi test tay)
Khi gặp lỗi ở bước nào, chỉ cần chụp lại:
1. Ảnh màn hình khung chat + timeline bên phải (hoặc màn hình `/trips/...`).
2. Dòng log `[hybrid-optimizer]` tương ứng trong terminal `npm run dev`.
3. (Nếu có) ID cuộc chat trên URL hoặc bản ghi tương ứng ở `/admin/assistant-traces`.

