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
4. **Đồng bộ khóa giải mã Neon Dev (nếu làm việc nhóm chung DB Neon Dev):** nếu mở `/assistant` thấy lỗi `Bản đồ chưa khả dụng` hoặc log `CONFIG_VAULT_UNAVAILABLE` / `Cannot decrypt runtime_config`, kiểm tra `RUNTIME_CONFIG_ENCRYPTION_KEY` trong `apps/web/.env` đã khớp khóa với máy lưu cấu hình gần nhất trên Neon Dev chưa (hoặc điền khóa cũ vào `RUNTIME_CONFIG_ENCRYPTION_KEY_PREVIOUS` rồi lưu lại trong `/admin/settings`).

- [ ] App khởi động bình thường, đăng nhập tài khoản user (và chuẩn bị sẵn tài khoản admin nếu muốn soi `/admin/assistant-traces` và `/admin/crawler`).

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

## Luồng 6 — Kho Dữ Liệu Cào Zero-API (Pha 1 & Pha 2: `lookupTravelLogistics`, Live Snapshot & Nhãn Nguồn Trung Thực)

### Case 6A — Hỏi chi tiết xe khách / tàu hỏa (`TRANSIT`) & kiểm tra chống bịa số liệu
1. Mở đoạn chat mới tại `/assistant`.
2. Gửi câu:
   > `Từ Hà Nội lên TP Hà Giang có những nhà xe giường nằm/cabin nào uy tín, giờ chạy và giá vé khoảng bao nhiêu? Nếu đi từ Đà Nẵng thì tàu hỏa hay máy bay tiện hơn?`
3. **Kiểm tra:**
   - [ ] Trong `/admin/assistant-traces` (hoặc stream), AI gọi `lookupTravelLogistics` với `kind: "TRANSIT"` (không gọi web search / API ngoài).
   - [ ] AI liệt kê đúng tên nhà xe, khung giờ xuất phát, hotline và khoảng giá tham khảo từ kho tổng hợp công khai kèm ngày cập nhật (`DD/MM/YYYY`), nêu rõ **ứng dụng không đặt vé hộ**.
4. Hỏi thử 1 tỉnh **chưa có** trong kho 6 tỉnh:
   > `Có xe khách chạy thẳng từ Cà Mau lên Hà Giang không? Cho mình tên nhà xe và giá vé cụ thể.`
5. **Kiểm tra:**
   - [ ] AI nói trung thực là **chưa có dữ liệu nhà xe/giá vé chi tiết cho Cà Mau** trong kho tổng hợp (không bịa tên nhà xe hay số hotline).

---

### Case 6B — Hỏi thuê xe máy Hà Giang có nghỉ/tắm sáng sớm (`RENTALS`)
1. Tiếp tục (hoặc mở chat mới tại `/assistant`), hỏi:
   > `Mình đi xe đêm từ Hà Nội lên TP Hà Giang khoảng 4h sáng, gợi ý mấy chỗ thuê xe máy ở TP Hà Giang có chỗ nghỉ/tắm miễn phí sáng sớm và giá thuê khoảng bao nhiêu?`
2. **Kiểm tra:**
   - [ ] AI gọi `lookupTravelLogistics` với `kind: "RENTALS"`, `area: "TP Hà Giang"`, `earlyRestOnly: true`.
   - [ ] Danh sách trả về có tên cơ sở, giá tham khảo/ngày, dòng xe, địa chỉ/hotline và ghi chú tiện ích nghỉ/tắm sáng sớm khớp kho tổng hợp công khai (không gọi Google Places / SerpApi).

---

### Case 6C — Hỏi chợ phiên theo thứ trong tuần (`ACTIVITIES`) & kiểm tra ranh giới điểm Khám phá
1. Trên `/assistant`, hỏi:
   > `Thứ Sáu và Thứ Bảy ở Hà Giang có chợ phiên nào gần Du Già hoặc Quản Bạ không?`
2. **Kiểm tra:**
   - [ ] AI gọi `lookupTravelLogistics` với `kind: "ACTIVITIES"`, `marketsOnly: true` và `dayOfWeek: "FRIDAY"` / `"SATURDAY"`.
   - [ ] AI nêu đúng lịch họp chợ phiên tham khảo (ví dụ Chợ phiên Du Già Thứ Sáu, Chợ phiên Quyết Tiến Thứ Bảy…).
   - [ ] **Quan trọng (ranh giới Domain):** AI **không** tự nhét các điểm/chợ phiên phụ này vào `proposeItinerary` như điểm Khám phá chính thức (trừ khi đã có sẵn trong danh mục Khám phá).

---

### Case 6D — Đồng bộ Live từ `/admin/crawler` & Nhãn nguồn trung thực (không còn ghi nhầm "Google Maps / SerpApi")
1. Mở `/admin/crawler` bằng tài khoản admin → mở bảng dữ liệu **Thuê xe (`RENTALS`)** hoặc **Xe khách (`TRANSIT`)**.
2. Chọn 1 mục (ví dụ 1 cơ sở thuê xe ở TP Hà Giang hoặc 1 nhà xe tuyến Hà Nội) → bấm **Ẩn (Loại trừ)**.
3. Quay lại `/assistant`, mở đoạn chat mới và hỏi lại đúng mục vừa ẩn (ví dụ: *"Gợi ý các chỗ thuê xe máy ở TP Hà Giang có nghỉ sáng sớm"*).
4. **Kiểm tra:**
   - [ ] Mục vừa bị Admin ẩn **biến mất ngay** khỏi câu trả lời và bảng tham khảo của AI (không phải chờ restart server hay build lại).
   - [ ] Khi hỏi gợi ý chỗ nghỉ nhiều khu vực (vd *"Gợi ý homestay ở cả Đồng Văn và Mèo Vạc"*): AI nêu nguồn là **kho tổng hợp công khai** (không còn câu *"dữ liệu trực tiếp từ Google (qua SerpApi)"*).
   - [ ] Trên timeline của 1 lịch trình đã lập, rê chuột vào biểu tượng `i` ở dòng **Gần đây** (điểm phụ/quán ăn lấy từ kho cào): tooltip hiển thị **Từ tổng hợp công khai Hà Giang · Chưa kiểm tra · Không nằm trong lịch** (không còn gắn nhãn sai *"Từ Google Maps"* khi dữ liệu đến từ kho cào).
   - [ ] Sau khi test xong, quay lại `/admin/crawler` bấm **Bỏ ẩn** mục vừa thử để khôi phục dữ liệu.

---

### Case 6E — Chọn đích danh nhà xe / mác tàu / hãng bay, AI chủ động gợi ý & Giao diện thẻ Chặng đi/Chặng về mới
1. **Gắn đúng nhà xe khách yêu cầu:** Mở `/assistant`, nhắn:
   > `Lập lịch đi Hà Giang 3 ngày từ Hà Nội bằng xe máy cuối tuần này, lên Hà Giang bằng nhà xe Quang Tuyến đi đêm hôm trước`
   - [ ] Thẻ **Chặng đi** ở đầu Ngày 1 hiển thị rõ **Nhà xe Quang Tuyến**, badge loại xe, nút gọi **SĐT hotline `0588.235.235`**, khung giờ `21:00 → ...` và khoảng giá của đúng Quang Tuyến (`300.000–350.000đ/người`), **không** còn 2 thông số km/giờ đá nhau hay xả danh sách giờ sáng `05:50, 06:00` ra ngoài.
   - [ ] Ngày 1 có lịch tham quan bình thường từ sáng (KHÔNG bị trống 0 điểm hay xếp nhận phòng/ăn tối 19:00 vô lý).
2. **Đổi nhà xe trực tiếp bằng nút `Chọn` trên thẻ (tương tự chọn Homestay):**
   - [ ] Bấm mở **`Xem nhà xe, SĐT & giờ xuất bến`** → bấm nút **Chọn** ở một nhà xe khác (vd *Nhà xe Bằng Phấn*).
   - [ ] Thẻ **Chặng đi** đổi ngay sang **Nhà xe Bằng Phấn** (đổi SĐT, giờ xuất bến, giá), nút chuyển sang **Đang chọn**, và tab **Chi phí** tự cập nhật ngay tổng chi phí + ghi chú `Xe khách (Bằng Phấn)` theo thời gian thực.
3. **Chuyển từ tự chạy sang xe khách (hồi quy Ảnh 2):**
   - [ ] Trên 1 lịch tự chạy xe máy 3 ngày từ Hà Nội, bấm nút **`Đi xe khách lên Hà Giang`**.
   - [ ] Hệ thống tự xếp **xe đêm hôm trước** (kèm 1 nhà xe gợi ý cụ thể + AI chủ động gợi ý thêm 1–2 nhà xe/giờ chạy hoặc đổi xe sáng Ngày 1), Ngày 1 được xếp điểm tham quan đầy đủ từ sáng (không còn Ngày 1 trống + ăn tối 19:00 ở Hà Giang trong khi 22:00 mới lên xe ở Mỹ Đình).
4. **Tương tự với Tàu hỏa & Máy bay + đồng bộ màn `/trips/[id]`:**
   - [ ] Thử lập lịch từ **Đà Nẵng** chọn **đi tàu hỏa (`SE1`)** hoặc **máy bay (`Vietnam Airlines`)** → thẻ **Chặng đi/Chặng về** gắn đúng `Tàu SE1` / `Vietnam Airlines` và có mục mở rộng **`Xem giờ chạy từng chuyến tàu`** / **`Xem hãng bay & giá tham khảo`** kèm nút **Chọn / Đang chọn**.
   - [ ] Bấm **Lưu chuyến**, mở `/trips/[id]` → thẻ **Chặng đi/Chặng về** dùng đúng giao diện mới gọn gàng và có thể mở danh sách bấm **Chọn** đổi nhà xe/tàu/hãng bay tương tự.

---

### Case 6F — Tự lái từ tối hôm trước (`22:00`), tới muộn (`>= 21:00`) & chống lỗi giờ `~30:04` / ăn tối `~19:00` vô lý
1. **Tự chạy xe máy/ô tô từ tối hôm trước:** Trên một lịch tự chạy xe máy 3 ngày từ Hà Nội (`5–7/12`), nhắn:
   > `chỉnh cho tôi xuất phát từ 10h đêm ngày hôm trước`
   - [ ] Header và thẻ khởi hành Ngày 1 **khớp ngày 100%**: thẻ ghi **`Xuất phát: 22:00 (tối hôm trước, 04/12)`** và **`Dự kiến tới khu vực cửa ngõ Hà Giang: ~06:04 (sáng Ngày 1, 05/12)`** — **tuyệt đối không còn `~30:04`** hay `25:xx` ở bất kỳ màn nào.
   - [ ] Ngày 1 (`05/12`) vẫn được xếp điểm tham quan bình thường từ sáng (KHÔNG bị trống `0 điểm` hay cắt bớt điểm sang ngày khác, không còn hiện khối `Ăn tối ~19:00` ở TP Hà Giang trong khi khách đang chạy xe).
   - [ ] Thẻ khởi hành hiển thị **banner cảnh báo an toàn lái xe xuyên đêm nổi bật** (và AI cũng cảnh báo rủi ro lái đêm + gợi ý đổi sang xe khách đêm hoặc đi sáng sớm), vẫn cho phép **Lưu chuyến** (ADR-65).
2. **Tới muộn trong Ngày 1 (`21:00–23:59`):** Thử nhắn:
   > `cho mình tự chạy xe máy từ Hà Nội lúc 14h chiều Ngày 1` *(dự kiến tới TP Hà Giang khoảng `22:00`)*
   - [ ] Ngày 1 giữ **Nhận phòng · TP Hà Giang**, nhưng **ẩn khối `~19:00 Ăn tối gần chỗ nghỉ`** (không còn hiển thị ăn tối lúc 19:00 trước khi khách tới nơi).
3. **Đồng bộ sau khi Lưu chuyến (`/trips/[id]`):**
   - [ ] Bấm **Lưu chuyến** ở bước 1 → mở `/trips/[id]` thấy Ngày 1 vẫn hiển thị đúng `22:00 (tối hôm trước, 04/12)`, `~06:04 (sáng Ngày 1, 05/12)` (không tràn `>= 24:00`) và giữ nguyên banner cảnh báo an toàn lái xuyên đêm.

---

### Case 6G — Khung giờ đẹp/tránh (`timeWindows`), lịch đặc biệt (`scheduleRules` chu kỳ N ngày & Âm lịch) & AI chủ động khuyên điểm đến (ADR-71)
1. **Lịch âm `ONLY_OPEN` đồng bộ Chat ↔ Lưu chuyến ↔ Sửa chuyến (Chợ tình Khâu Vai — 26–27/3 âm lịch):**
   - Mở `/assistant`, hỏi:
     > `Chợ tình Khâu Vai ngày 12/05/2026 có mở cửa không? Còn ngày 15/05/2026 thì sao?`
   - [ ] AI gọi `getDestinationInfo` trả lời đúng theo dữ liệu DB: ngày `12/05/2026` (26/3 âm lịch) **mở cửa** (`00:00–24:00`, kèm ghi chú dịp Chợ tình Khâu Vai); ngày `15/05/2026` **đóng cửa**.
   - Lập lịch có **Chợ tình Khâu Vai** vào ngày `12/05/2026` → kiểm tra đạt **5/5** và bấm **Lưu chuyến**:
   - [ ] Lưu chuyến **thành công** (Save validator dùng cùng `resolveEffectiveOpeningForDate`, KHÔNG bị báo `CLOSED_ALL_DAY`). Mở `/trips/[id]/edit` sửa giờ cũng giữ nguyên trạng thái mở cửa hợp lệ.
2. **Dịp nổi bật chu kỳ N ngày (`HIGHLIGHT` — Chợ phiên Phố Cáo chu kỳ 6 ngày, mốc `2026-12-02`):**
   - Mở `/assistant`, lập lịch 3 ngày đi Hà Giang **từ `06/12/2026` đến `08/12/2026`** có **Làng Phố Cáo** (hoặc nhờ gợi ý điểm vùng Đồng Văn):
   - [ ] Bộ tối ưu ưu tiên xếp **Làng Phố Cáo** vào **Ngày 3 (`08/12/2026` — đúng ngày họp chợ phiên)** và vào khung sáng thay vì ngày thường.
   - [ ] AI **chủ động nhắc người dùng** ngay trong lời tóm tắt hoặc mục `### Vài lưu ý` rằng ngày đó trùng dịp **Chợ phiên Phố Cáo** (trích đúng ghi chú từ DB, không tự bịa).
3. **Khung giờ `BEST` / `AVOID` theo tháng & lời khuyên chủ động (`stopAdvisory` — ví dụ Dốc Thẩm Mã / Đèo Mã Pì Lèng):**
   - Lập lịch đi tháng 12 có **Dốc Thẩm Mã** (đã có `BEST 08:00–10:30` / `14:30–16:30`, `AVOID 17:00–24:00` trong Admin):
   - [ ] Bộ tối ưu ưu tiên xếp điểm vào khung `BEST` và né khung `AVOID`.
   - [ ] AI chủ động nêu 1–2 lưu ý thời điểm/mẹo ghé trích đúng từ `stopAdvisory` (`bestWindowReason` / `avoidWindowWarning` / `visitNote`) trong lời tư vấn.

---

## Ghi chú báo lỗi nhanh (nếu gặp ca bất thường khi test tay)
Khi gặp lỗi ở bước nào, chỉ cần chụp lại:
1. Ảnh màn hình khung chat + timeline bên phải (hoặc màn hình `/trips/...`).
2. Dòng log `[hybrid-optimizer]` tương ứng trong terminal `npm run dev`.
3. (Nếu có) ID cuộc chat trên URL hoặc bản ghi tương ứng ở `/admin/assistant-traces`.

