# Sổ Tay Test Tay 1 Lượt (End-to-End) — Toàn Bộ Luồng Lập Hành Trình Hà Giang

**Mục đích:** Đi **đúng 1 lượt tuyến tính từ trên xuống dưới** (~25–30 phút), mỗi màn hình chỉ mở **1 lần**, tận dụng lại phiên chat và chuyến đi vừa lưu để kiểm tra trọn bộ: Hybrid Optimizer v2 + PostGIS, Nghỉ trưa/Nhịp độ/Sở thích, Kho cào Zero-API & Nút `Chọn` nhà xe/tàu/bay, Tự lái xuyên đêm/tới muộn, **ADR-71 (Khung giờ `BEST`/`AVOID`, Lịch đặc biệt chu kỳ N ngày & Âm lịch `ONLY_OPEN`, AI chủ động khuyên `stopAdvisory`)**, Form, Sửa chuyến, In-Trip DP, Admin & Bảo mật.

**Môi trường:** Local (`http://localhost:3000`) + **Neon Development DB** (`PostGIS` + `GIST` index).
**Cập nhật:** 2026-12-03

---

## Tổng quan lộ trình 1 lượt

| Chặng | Màn hình chính | Nội dung kiểm tra | Thời lượng | Trạng thái |
| :--- | :--- | :--- | :---: | :---: |
| **0** | Terminal + DevTools | Khởi động server, log `[hybrid-optimizer]`, Console | 2 phút | [ ] |
| **1** | `/assistant` (Chat #1) | Lập lịch 3N2Đ, nghỉ trưa, co giờ, 5W1H, PostGIS, chọn homestay + F5 + Lưu | 6 phút | [ ] |
| **2** | `/assistant` (Chat #2–#3) | Sở thích Khám phá, nhịp độ `RELAXED`/`PACKED`, tự lái 22h đêm hôm trước & 14h tới muộn | 5 phút | [ ] |
| **3** | `/assistant` (Chat #4–#5) | Kho cào Zero-API (`TRANSIT`/`RENTALS`/`ACTIVITIES`), chọn nhà xe/tàu/bay + nút `Chọn` | 5 phút | [ ] |
| **4** | `/assistant` (Chat #6–#8) | **ADR-71:** Khâu Vai âm lịch `ONLY_OPEN`, Phố Cáo chu kỳ 6 ngày `HIGHLIGHT`, Dốc Thẩm Mã `BEST`/`AVOID` & `stopAdvisory`, ràng buộc cứng/Google Maps | 6 phút | [ ] |
| **5** | `/trips/new`, `/trips/[id]`, `/edit`, `/in-trip` | Form lập lịch, đối chiếu chuyến đã lưu, sửa chuyến Khâu Vai, In-Trip DP & `dpDropOptions` | 5 phút | [ ] |
| **6** | `/admin/crawler`, `/admin/assistant-traces` | Ẩn/hiện live crawler, nhãn nguồn trung thực, soi trace & kiểm tra bảo mật | 3 phút | [ ] |

---

## Chặng 0 — Chuẩn bị 1 lần duy nhất (~2 phút)

1. Mở terminal tại `d:\Khoa_luan_tot_nghiep\KLTN` và chạy:
   ```powershell
   npm run dev
   ```
2. Để cửa sổ terminal mở song song để soi dòng log mỗi khi tối ưu chạy:
   ```text
   [hybrid-optimizer] {"surface":"chat","mode":"v2","initialScore":...,"finalScore":...,"dpStatesEvaluated":...,"dpCacheHits":...,"movesAccepted":{...},"spatialSource":"POSTGIS",...,"elapsedMs":...}
   ```
3. Mở trình duyệt + **DevTools → Console & Network** (để kiểm tra **không** có `Maximum update depth exceeded` và **không** rò rỉ API key).
4. **Lưu ý Neon Dev (nếu dùng chung DB nhóm):** nếu thấy `Bản đồ chưa khả dụng` hoặc `CONFIG_VAULT_UNAVAILABLE`, kiểm tra `RUNTIME_CONFIG_ENCRYPTION_KEY` trong `apps/web/.env` khớp khóa lưu trên Neon Dev (hoặc đặt khóa cũ vào `RUNTIME_CONFIG_ENCRYPTION_KEY_PREVIOUS` rồi lưu lại ở `/admin/settings`).

- [ ] App chạy ổn định, đã đăng nhập tài khoản **user** (mở sẵn 1 cửa sổ ẩn danh hoặc tab khác cho tài khoản **admin** nếu muốn kiểm tra Chặng 6).

---

## Chặng 1 — `/assistant` (Chat #1): Lập lịch 3N2Đ, Nghỉ trưa, Co giờ, 5W1H, PostGIS & Chọn chỗ ở

> Chạy nối tiếp **trong cùng 1 đoạn chat** để tiết kiệm thao tác.

### T1.1 — Lập lịch 3N2Đ kinh điển & không còn "Nghỉ trưa muộn 16:45"
1. Mở `/assistant`, bấm **Đoạn chat mới**, gửi:
   > `Mình muốn đi Hà Giang 3 ngày 2 đêm bằng xe máy từ Hà Nội vào thứ 7 tuần này, 2 người, nhất định phải đi Đèo Mã Pì Lèng và Cột cờ Lũng Cú.`
2. **Kiểm tra:**
   - [ ] Bản lịch `v1` đủ 3 ngày, giữ cả **Đèo Mã Pì Lèng** và **Cột cờ Lũng Cú**, đạt **Kiểm tra 5/5**.
   - [ ] Tab **Ngày 2**: khối **Nghỉ trưa** nằm đúng khung trưa giữa các điểm (KHÔNG còn `16:45 – 17:45 · Nghỉ trưa muộn`).
   - [ ] Nếu có điểm được rút gọn nhẹ thời lượng (vd Phố cổ Đồng Văn `120p → 75p`), AI giải thích rõ và lịch vẫn **5/5**.
   - [ ] Terminal in `[hybrid-optimizer]` với `mode: "v2"`, `violationsAfter: 0`; Console **không có** `Maximum update depth exceeded`.

### T1.2 — Dịch giờ nghỉ trưa theo điểm dừng & co thời gian linh hoạt vẫn Lưu được
1. Trong cùng Chat #1, gửi:
   > `Ngày 2 mình muốn nghỉ trưa 90 phút sau Dốc Thẩm Mã nhưng vẫn giữ đủ các điểm trong ngày`
   *(Nếu Ngày 2 chưa có Dốc Thẩm Mã, đổi tên theo điểm đầu tiên của Ngày 2 hoặc nhắn: `Ngày 2 cho mình ăn trưa 90 phút lúc 11h30`)*
2. **Kiểm tra:**
   - [ ] AI **KHÔNG** nói *"chưa đặt riêng được giờ ăn trưa"* hay *"timeline chưa đổi"*.
   - [ ] Timeline **Ngày 2** thực sự dời khối **Nghỉ trưa (90 phút)** đúng vị trí/mốc giờ yêu cầu (kèm ghi chú *"Nghỉ trưa sớm theo yêu cầu"* nếu trước 11:15).
   - [ ] Các điểm sau tự lùi giờ, không vượt giờ đóng cửa `17:00`; nếu có co thời gian tham quan, AI nêu rõ điểm nào rút từ mấy phút xuống mấy phút (và báo rõ nếu ngắn hơn mức khuyến nghị tối thiểu).
   - [ ] Lịch vẫn đạt **Kiểm tra 5/5** và bật nút **Lưu chuyến**.

### T1.3 — Hỏi ngược giải trình 5W1H & tính trung thực
1. Trong cùng Chat #1, hỏi lần lượt:
   > `Sao chặng ngày 1 tính ra nhiều giờ lái thế? Hệ thống tính kiểu gì mà giờ đến trên lịch lại chênh với số giờ lái ở tiêu đề? Và vì sao ngày 2 lại sắp thứ tự như vậy?`
2. **Kiểm tra:**
   - [ ] AI nêu đúng căn cứ hệ thống: trần tốc độ trung bình an toàn (`40 km/h` xe máy / `50 km/h` ô tô), nghỉ dọc đường (`15 phút` mỗi `2 giờ` lái, hoặc `10 phút` khi nới lịch) và dừng chụp ảnh làm giờ đến thực tế dài hơn giờ lái thuần.
   - [ ] AI nêu đúng giờ đến/rời, thời lượng thực tế (`dayScheduleSummary`), điểm rút giờ (`trimmedVisits`) — **không bịa số**, **không dùng thuật ngữ nội bộ** (tên hàm/mã code).

### T1.4 — Gợi ý thêm điểm Khám phá thuận đường (PostGIS) & bấm chip không đứt luồng
1. Trong cùng Chat #1, gửi:
   > `Ngày 1 đang còn nhiều thời gian, gợi ý thêm điểm tham quan gần điểm đang có trong ngày 1 giúp mình`
2. **Kiểm tra:**
   - [ ] AI gợi ý 2–4 **điểm đến lớn trong danh mục Khám phá** (nêu khoảng cách/thuận đường, mở cửa đúng thứ; không dùng quán Google Maps làm nút thêm điểm chính).
   - [ ] Các chip có dạng `Thêm <tên điểm Khám phá> vào ngày 1`.
3. Bấm chọn **1 chip** thêm điểm:
   - [ ] Điểm mới được thêm vào đúng Ngày 1, AI **trả lời hoàn chỉnh** (không im lặng/đứt luồng), không dồn quá tải 6 điểm vào 1 ngày trong khi ngày khác trống `0 điểm`.

### T1.5 — Chọn homestay, giữ sau F5 & Lưu chuyến #1
1. Ở panel phải mục **Nhận phòng / Gợi ý chỗ nghỉ** của **Đêm 1**, bấm **Chọn** 1 homestay → kiểm tra đổi sang **`Chỗ nghỉ đã chọn (Đêm 1): <Tên homestay>`**.
2. Nhấn **F5** tải lại trang:
   - [ ] Chỗ nghỉ đã chọn Đêm 1 vẫn còn nguyên.
3. Gửi 1 câu ngắn (vd `Gợi ý thêm quán ăn trưa ngày 1 nhé`) để kiểm tra stream tiếp sau F5 mượt, không nhảy trắng hay báo lỗi Console.
4. **Bấm `Lưu chuyến`** → xác nhận lưu thành công (giữ link `/trips/[id]` của chuyến này để kiểm tra In-Trip ở **Chặng 5**).

---

## Chặng 2 — `/assistant` (Chat #2–#3): Cá nhân hóa mềm & Tự lái đêm / tới muộn

### T2.1 — Sở thích Khám phá (`interests`) & đổi Nhịp độ (`RELAXED` ↔ `PACKED`) *(Chat #2)*
1. Bấm **Đoạn chat mới**, gửi:
   > `Lập lịch đi Hà Giang 3 ngày từ Hà Nội bằng xe máy cuối tuần này, 2 người, mình rất thích bản làng dân tộc`
2. **Kiểm tra:**
   - [ ] Lịch ưu tiên rõ các điểm tag **Bản làng dân tộc** (thôn Tha, Nậm Đăm, Lô Lô Chải, Lũng Cẩm, Pả Vi…); nếu có bổ sung điểm nổi bật/thuận đường ngoài nhóm thì không để trống ngày và AI giải thích tự nhiên.
3. Nhắn tiếp trong Chat #2:
   > `Lịch hơi dày, đổi sang đi thư thả ít điểm mà ở lâu hơn nhé`
   - [ ] AI ghi `pace: "RELAXED"`, các ngày thoáng hơn, kết thúc sớm quanh `~17:00`, không nhồi thêm điểm phụ.
4. Nhắn đảo lại:
   > `Đổi sang đi nhiều trải nghiệm, giữ nhiều điểm hơn nhé`
   - [ ] AI ghi `pace: "PACKED"`, tận dụng khung ngày đến `~18:00`, ưu tiên giữ nhiều điểm hơn.

### T2.2 — Tự lái 22:00 tối hôm trước & tới muộn 14:00 (chống `~30:04` / ăn tối `~19:00`) *(Chat #3)*
1. Bấm **Đoạn chat mới**, lập lịch tự chạy xe máy từ Hà Nội (3 ngày, vd `5–7/12`):
   > `Lập lịch tự chạy xe máy từ Hà Nội đi Hà Giang 3 ngày từ 05/12/2026 đến 07/12/2026, 2 người`
2. Sau khi có lịch tự chạy, nhắn tiếp:
   > `chỉnh cho tôi xuất phát từ 10h đêm ngày hôm trước`
3. **Kiểm tra:**
   - [ ] Header & thẻ khởi hành Ngày 1 khớp ngày: **`Xuất phát: 22:00 (tối hôm trước, 04/12)`** và **`Dự kiến tới khu vực cửa ngõ Hà Giang: ~06:04 (sáng Ngày 1, 05/12)`** — **tuyệt đối không còn `~30:04` hay `25:xx`**.
   - [ ] Ngày 1 (`05/12`) vẫn xếp điểm tham quan bình thường từ sáng (KHÔNG trống `0 điểm`, không hiện khối `~19:00 Ăn tối`).
   - [ ] Hiện **banner cảnh báo an toàn lái xe xuyên đêm nổi bật** trên thẻ khởi hành; AI cũng cảnh báo rủi ro lái đêm nhưng vẫn cho phép **Lưu chuyến**.
   - [ ] **Bấm `Lưu chuyến`** (nhớ chuyến này để đối chiếu ở **T5.2**).
4. Trong cùng Chat #3, test thêm ca **tới muộn trong Ngày 1 (`>= 21:00`)**:
   > `cho mình tự chạy xe máy từ Hà Nội lúc 14h chiều Ngày 1`
   - [ ] Ngày 1 giữ **Nhận phòng · TP Hà Giang** nhưng **ẩn khối `~19:00 Ăn tối gần chỗ nghỉ`**.

---

## Chặng 3 — `/assistant` (Chat #4–#5): Kho Cào Zero-API & Nút `Chọn` Nhà Xe / Tàu / Máy Bay

### T3.1 — Hỏi đáp Zero-API (`TRANSIT`, `RENTALS`, `ACTIVITIES`) & chống bịa *(Chat #4)*
1. Bấm **Đoạn chat mới**, gửi lần lượt 4 câu:
   - **Xe khách / Tàu / Bay (`TRANSIT`):**
     > `Từ Hà Nội lên TP Hà Giang có những nhà xe giường nằm/cabin nào uy tín, giờ chạy và giá vé khoảng bao nhiêu? Nếu đi từ Đà Nẵng thì tàu hỏa hay máy bay tiện hơn?`
     - [ ] AI liệt kê đúng nhà xe, khung giờ, hotline, khoảng giá từ **kho tổng hợp công khai** kèm ngày cập nhật (`DD/MM/YYYY`), nói rõ ứng dụng không đặt vé hộ.
   - **Tỉnh ngoài kho 6 tỉnh (chống bịa):**
     > `Có xe khách chạy thẳng từ Cà Mau lên Hà Giang không? Cho mình tên nhà xe và giá vé cụ thể.`
     - [ ] AI nói trung thực **chưa có dữ liệu nhà xe/giá vé chi tiết cho Cà Mau** (không bịa tên nhà xe hay SĐT).
   - **Thuê xe có nghỉ sáng sớm (`RENTALS`):**
     > `Mình đi xe đêm từ Hà Nội lên TP Hà Giang khoảng 4h sáng, gợi ý mấy chỗ thuê xe máy ở TP Hà Giang có chỗ nghỉ/tắm miễn phí sáng sớm và giá thuê khoảng bao nhiêu?`
     - [ ] Trả danh sách cơ sở có tiện ích nghỉ/tắm sáng sớm, giá, dòng xe, địa chỉ/hotline từ kho tổng hợp.
   - **Chợ phiên theo thứ (`ACTIVITIES`) + ranh giới Domain:**
     > `Thứ Sáu và Thứ Bảy ở Hà Giang có chợ phiên nào gần Du Già hoặc Quản Bạ không?`
     - [ ] Nêu đúng lịch chợ phiên tham khảo (vd Du Già Thứ Sáu, Quyết Tiến Thứ Bảy…) và **không** tự nhét điểm phụ này vào `proposeItinerary` như điểm Khám phá chính thức.

### T3.2 — Chọn đích danh nhà xe (`Quang Tuyến`), nút `Chọn` đổi hãng & chuyển sang xe khách đêm *(Chat #5)*
1. Bấm **Đoạn chat mới**, gửi:
   > `Lập lịch đi Hà Giang 3 ngày từ Hà Nội bằng xe máy cuối tuần này, lên Hà Giang bằng nhà xe Quang Tuyến đi đêm hôm trước`
2. **Kiểm tra:**
   - [ ] Thẻ **Chặng đi** đầu Ngày 1 gắn đúng **Nhà xe Quang Tuyến**, badge loại xe, SĐT hotline `0588.235.235`, khung giờ `21:00 → ...`, giá đúng của Quang Tuyến (`300.000–350.000đ/người`), không xả danh sách giờ sáng ra ngoài.
   - [ ] Ngày 1 có lịch tham quan từ sáng (không trống 0 điểm, không hiện ăn tối 19:00 vô lý).
3. **Đổi nhà xe trực tiếp trên thẻ:**
   - [ ] Mở **`Xem nhà xe, SĐT & giờ xuất bến`** → bấm **`Chọn`** ở **Nhà xe Bằng Phấn** → thẻ đổi ngay sang Bằng Phấn, nút chuyển **`Đang chọn`**, và tab **Chi phí** tự cập nhật tổng + ghi chú `Xe khách (Bằng Phấn)`.
4. **Hồi quy chuyển Tự chạy → Xe khách:** trên 1 lịch tự chạy xe máy từ Hà Nội (hoặc nhắn `đổi sang tự chạy xe máy từ Hà Nội` rồi bấm chip **`Đi xe khách lên Hà Giang`**):
   - [ ] Tự xếp **xe đêm hôm trước** + Ngày 1 có lịch tham quan đầy đủ từ sáng + AI chủ động gợi ý thêm 1–2 nhà xe hoặc phương án xe sáng.
5. **Tàu hỏa / Máy bay từ Đà Nẵng + Lưu chuyến:** nhắn:
   > `Đổi xuất phát từ Đà Nẵng, bay Vietnam Airlines ra Hà Nội rồi đi xe khách lên Hà Giang` *(hoặc thử `đi tàu hỏa SE1`)*
   - [ ] Thẻ Chặng đi/về gắn đúng `Vietnam Airlines` (hoặc `Tàu SE1`), mở rộng có danh sách kèm nút **`Chọn` / `Đang chọn`**.
   - [ ] **Bấm `Lưu chuyến`** (đối chiếu ở **T5.2**).

---

## Chặng 4 — `/assistant` (Chat #6–#8): ADR-71 Timing, Lịch Đặc Biệt & Ràng Buộc Cứng

### T4.1 — Lịch âm `ONLY_OPEN`: Chợ tình Khâu Vai (26–27/3 âm lịch) *(Chat #6)*
1. Bấm **Đoạn chat mới**, hỏi:
   > `Chợ tình Khâu Vai ngày 12/05/2026 có mở cửa không? Còn ngày 15/05/2026 thì sao?`
2. **Kiểm tra:**
   - [ ] AI trả lời đúng theo dữ liệu điểm đến: **`12/05/2026` (26/3 âm lịch) mở cửa (`00:00–24:00`)** kèm ghi chú dịp Chợ tình Khâu Vai; **`15/05/2026` đóng cửa**.
3. Nhắn tiếp trong Chat #6 để lập lịch vào đúng ngày lễ hội:
   > `Lập lịch đi Hà Giang 2 ngày từ 12/05/2026 đến 13/05/2026 bằng xe máy từ TP Hà Giang, nhất định phải đi Chợ tình Khâu Vai`
   - [ ] Lịch xếp **Chợ tình Khâu Vai** hợp lệ, đạt **Kiểm tra 5/5**.
   - [ ] **Bấm `Lưu chuyến` → lưu thành công** (không bị Save validator báo `CLOSED_ALL_DAY`; giữ chuyến này để mở `/edit` ở **T5.2**).

### T4.2 — Dịp `HIGHLIGHT` chu kỳ 6 ngày (Phố Cáo), `BEST`/`AVOID` (Dốc Thẩm Mã) & AI khuyên `stopAdvisory` *(Chat #7)*
1. Bấm **Đoạn chat mới**, gửi:
   > `Lập lịch đi Hà Giang 3 ngày từ 06/12/2026 đến 08/12/2026 bằng xe máy từ TP Hà Giang, 2 người, nhất định có Làng Phố Cáo và Dốc Thẩm Mã`
2. **Kiểm tra:**
   - [ ] **Làng Phố Cáo** (chu kỳ 6 ngày, mốc `2026-12-02`) được bộ tối ưu ưu tiên xếp vào **Ngày 3 (`08/12/2026` — đúng ngày họp chợ phiên)** vào khung buổi sáng.
   - [ ] **Dốc Thẩm Mã** được xếp vào khung **`BEST`** (`08:00–10:30` hoặc `14:30–16:30`) và né khung **`AVOID`** (`17:00–24:00`).
   - [ ] AI **chủ động khuyên người dùng** ngay trong lời tóm tắt hoặc mục `### Vài lưu ý` về dịp **Chợ phiên Phố Cáo** trùng ngày và lý do khung giờ đẹp / mẹo ghé trích đúng từ DB (`stopAdvisory`), không tự bịa lý do.

### T4.3 — Ràng buộc cứng (`CLOSED`) & Điểm ngoài danh mục Google Maps (`4/5`) *(Chat #8)*
1. Bấm **Đoạn chat mới**, thử khóa cứng 1 điểm đóng cửa theo thứ (vd Chợ tình Khâu Vai ngày `15/05/2026`, hoặc chợ phiên Chủ Nhật ép vào Thứ Sáu):
   > `Lập lịch 1 ngày 15/05/2026 đi Chợ tình Khâu Vai từ TP Hà Giang`
   - [ ] Bộ kiểm tra báo **VIOLATION (`CLOSED`)**, không giả vờ PASS và **chặn Lưu chuyến**.
2. Thử thêm 1 điểm ngoài danh mục (Google Maps) vào 1 lịch bình thường rồi hỏi ngược:
   > `Vì sao mục kiểm tra chỉ đạt 4/5 thế? Thiếu gì và có lưu được không?`
   - [ ] Điểm gắn nhãn **chưa kiểm tra / ngoài danh mục** (`INSUFFICIENT_DATA`), AI giải trình trung thực đúng mục thiếu dữ liệu từ `uncheckedReasons` và nhắc rõ điều kiện xác nhận/lưu.

---

## Chặng 5 — Form `/trips/new`, Chi Tiết `/trips/[id]`, Sửa Chuyến `/edit` & Đang Đi `/in-trip`

### T5.1 — Lập lịch từ Form (`/trips/new`) với Sở thích & Nhịp độ
1. Mở `/trips/new`: nhập xuất phát `Hà Nội`, Thứ 7 gần nhất, `3` ngày, `Xe máy`.
2. Chọn **Sở thích**: `Bản làng dân tộc` + `Thư giãn` (khớp 5 tag trang `/explore`).
3. Thử `Thư thả (RELAXED)` rồi đổi sang `Nhiều trải nghiệm (PACKED)` → bấm **Tạo hành trình đề xuất**.
4. **Kiểm tra:**
   - [ ] Terminal in `[hybrid-optimizer]` với `"surface":"form","mode":"v2"`.
   - [ ] Bản `Thư thả` thoáng và kết thúc sớm hơn `Nhiều trải nghiệm`; ưu tiên các điểm đúng sở thích.
   - [ ] Bấm **Lưu chuyến đi** thành công → chuyển sang `/trips/[id]`.

### T5.2 — Đối chiếu các chuyến đã lưu trên `/trips/[id]` & `/trips/[id]/edit`
1. Mở chuyến **T3.2** (xe khách/tàu/bay) tại `/trips/[id]`:
   - [ ] Thẻ **Chặng đi/Chặng về** dùng giao diện mới gọn gàng, mở danh sách bấm **`Chọn`** đổi hãng/chuyến hoạt động giống `/assistant`.
2. Mở chuyến **T2.2** (tự lái 22:00 tối hôm trước) tại `/trips/[id]`:
   - [ ] Ngày 1 vẫn hiển thị `22:00 (tối hôm trước, 04/12)`, `~06:04 (sáng Ngày 1, 05/12)` (không tràn `>= 24:00`) và giữ nguyên banner cảnh báo an toàn lái xuyên đêm.
3. Mở chuyến **T4.1** (Chợ tình Khâu Vai `12/05/2026`) → bấm **Chỉnh sửa (`/trips/[id]/edit`)**:
   - [ ] Chợ tình Khâu Vai hiển thị mở cửa hợp lệ ngày `12/05/2026`, thử đổi nhẹ giờ tham quan và kiểm tra trước khi lưu vẫn **đạt (không báo `CLOSED_ALL_DAY`)**.

### T5.3 — Chế độ đang đi (`/trips/[id]/in-trip`)
1. Mở chuyến **T1.5** (hoặc **T5.1**) → bấm vào **Chế độ đang đi (`/trips/[id]/in-trip`)**.
2. **Đánh dấu đã đi + trễ giờ:** đánh dấu điểm #1 là **Đã tham quan (`Elapsed visit`)**, báo trễ thêm `60 phút` (`CHANGE_TIME`) → bấm **Sắp xếp lại**:
   - [ ] Điểm đã đi **không đổi giờ / không bị xóa**; các điểm còn lại được Stage 1 Bitmask DP xếp lại hợp lệ theo giờ mở cửa.
3. **Điểm kết thúc bắt buộc quá hạn (`mandatoryEndpoint`):** đặt hạn chót chặt sao cho không đi hết các điểm còn lại → bấm **Sắp xếp lại**:
   - [ ] Hệ thống **KHÔNG tự xóa điểm**, trả về các phương án gợi ý tập con tối ưu (`dpDropOptions` trên màn hình & Network `/api/trips/.../replan`).
4. **Điểm thay thế gần nhất (PostGIS KNN):** bấm tìm điểm thay thế gần vị trí hiện tại:
   - [ ] Xếp theo khoảng cách thực tế gần nhất và chỉ gợi ý điểm mở cửa hợp lệ.

---

## Chặng 6 — Admin (`/admin/crawler`, `/admin/assistant-traces`) & Bảo Mật Cuối Lượt

### T6.1 — Đồng bộ Live `/admin/crawler` & Nhãn nguồn trung thực
1. Mở `/admin/crawler` (tài khoản admin) → mở bảng **Thuê xe (`RENTALS`)** hoặc **Xe khách (`TRANSIT`)** → bấm **Ẩn (Loại trừ)** 1 mục bất kỳ.
2. Sang `/assistant` (chat mới), hỏi lại đúng nhóm đó:
   - [ ] Mục vừa ẩn **biến mất ngay lập tức** (không cần restart server).
   - [ ] Hỏi *"Gợi ý homestay ở cả Đồng Văn và Mèo Vạc"*: AI ghi nguồn **kho tổng hợp công khai** (không còn ghi nhầm *"Google qua SerpApi"*).
   - [ ] Trên timeline 1 lịch đã lập, rê chuột vào biểu tượng `i` ở dòng **Gần đây** (điểm từ kho cào): tooltip hiển thị **`Từ tổng hợp công khai Hà Giang · Chưa kiểm tra · Không nằm trong lịch`** (không gắn nhầm *"Từ Google Maps"*).
3. Quay lại `/admin/crawler` bấm **Bỏ ẩn** mục vừa thử để khôi phục dữ liệu.

### T6.2 — Soi Trace tổng hợp tại `/admin/assistant-traces`
1. Mở `/admin/assistant-traces`, chọn nhanh các phiên vừa test ở Chặng 1, 2, 3, 4:
   - [ ] Chat #1: thấy `recordTripInfo` (`dayWindows.lunchAfterDestinationId` / `lunchStartMinute`), `proposeItinerary` (`optimizationTrace`, `lunchByDay`, `dayScheduleSummary`, `timingBasis`, `trimmedVisits`, `spatialSource: "POSTGIS"`).
   - [ ] Chat #2: thấy `listDestinations` có `matchesInterests: true` và `proposeItinerary` có `interestAlignment`.
   - [ ] Chat #4: thấy `lookupTravelLogistics` (`TRANSIT` / `RENTALS` / `ACTIVITIES`) không gọi API ngoài.
   - [ ] Chat #7: thấy `listDestinations` có `specialEventsOnTrip` / `bestMonths` và `proposeItinerary.dayScheduleSummary` có `stopAdvisory` (`specialEvent`, `bestWindowReason`, `visitNote`).

### T6.3 — Kiểm tra bảo mật & không rò rỉ khóa
1. Kiểm tra lại DevTools → **Network** (`/api/ai/chat`, `/api/trips/...`) & **Console** suốt phiên test:
   - [ ] Tuyệt đối **không** xuất hiện `OPENAI_API_KEY`, `STADIA_MAPS_API_KEY` hay `DATABASE_URL` trong browser bundle, API response hay console log.

---

## Ghi chú báo lỗi nhanh (nếu gặp ca bất thường)
Khi gặp lỗi ở mã case nào (vd `T4.2`), chỉ cần chụp lại:
1. Ảnh màn hình khung chat + timeline bên phải (hoặc `/trips/...`).
2. Dòng log `[hybrid-optimizer]` tương ứng trong terminal `npm run dev`.
3. (Nếu có) ID cuộc chat trên URL hoặc bản ghi tương ứng ở `/admin/assistant-traces`.
