# 19 — Đối chiếu chất lượng lập hành trình: KLTN vs ChatGPT vs Gemini

- **Ngày:** 2026-11-29
- **Trạng thái:** Phân tích và đề xuất, **chưa sửa code**. Mục đánh dấu ⚖️ là thay đổi quy tắc sản phẩm, cần chủ dự án duyệt và ghi ADR trước khi làm.
- **Ca tham chiếu:** gia đình 3 người (2 người lớn + bé 4 tuổi), đi từ 96 Định Công – Hà Nội, khoảng 5 ngày tính cả di chuyển, xe khách lên Hà Giang rồi thuê xe, muốn săn mây, đi được nhiều nơi, văn hóa, ngân sách khoảng 10 triệu.
- **Nguồn:**
  - KLTN: hội thoại `06a4bbcf-15df-4ed9-9708-f16cd8409a64` trên production, đọc trực tiếp JSON từ `GET /api/ai/assistant-conversations/{id}` (các part `data-trip-info`, `data-itinerary`, `data-timeline`, `data-cost`, `data-access-leg`).
  - ChatGPT: `Lập hành trình Hà Giang.pdf` (16 trang). Gemini: `Lịch trình du lịch Hà Giang 5 ngày - Google Gemini.pdf` (6 trang; bản PDF bị lặp khối do lúc xuất file, không tính là lỗi nội dung).
  - Code: nhánh `master` tại commit `9632b61`.
- **Liên quan:** [17-itinerary-planning-redesign.md](17-itinerary-planning-redesign.md) đã phân tích việc đi ngược đường, chỗ nghỉ đêm và ngày trống. Tài liệu này không lặp lại phần đó, chỉ ghi những gì ca mới cho thấy vẫn chưa được giải quyết.

---

## 1. Kết luận nhanh

KLTN có **hạ tầng tốt nhất trong ba hệ thống**: tuyến đường được định tuyến thật (Google Maps), có bộ kiểm tra tất định, bản đồ theo ngày, bảng chi phí ghi rõ công thức, chặng tiếp cận đi/về và lưu được chuyến. ChatGPT và Gemini không có những thứ này.

Tuy vậy, **chất lượng hành trình của KLTN kém hơn rõ rệt** ở đúng những điểm khách hàng quan tâm nhất trong ca này: lịch không tính tới bé 4 tuổi, săn mây gần như không có, bỏ mất Lũng Cú, ăn trưa lúc 16:05, ngày cuối lái xe đường đèo trong bóng tối, và sau khi khách đổi giờ xe thì lịch, chi phí và chặng xe khách không còn khớp nhau, dù bộ kiểm tra vẫn báo **5/5 đạt**.

Nguyên nhân gốc không nằm ở mô hình AI mà ở **bốn khoảng trống kiến trúc**:

1. **Không có hồ sơ đoàn.** `tripInfo` không có chỗ lưu trẻ em, người già, số phòng hay phong cách chi tiêu. Requirement gửi cho planner có `companions = null` và `mobilityConstraints = null`, nên mọi luật "phù hợp trẻ nhỏ" đều không chạy.
2. **Mặc định thiên về dồn điểm.** Nhịp mặc định là `PACKED`, sở thích mặc định có `ADVENTURE`, server tự lấp điểm khi ngày còn trống, và danh sách "điểm nổi bật" được so theo tên. Kết quả là một bãi hiking (Pả Vi Thượng) được thêm vào lịch, trong khi Lũng Cú bị bỏ.
3. **Bộ kiểm tra chỉ soát giờ mở cửa và thời gian di chuyển.** Bữa trưa, giờ trời tối, tổng thời gian lái xe trong ngày, độ khớp với chặng xe khách, độ khớp chỗ nghỉ và mức phù hợp với thành viên đều không được kiểm. Kiểm tra `MOBILITY` đạt chỉ vì không có dữ liệu để kiểm.
4. **Trạng thái không được lan truyền.** Khi chặng tiếp cận đổi, server chỉ tính lại chi phí, còn lịch thì giữ nguyên. Lời nhắc hệ thống lại giới hạn câu trả lời ở 3 câu và cấm nói "hệ thống đã lược", nên trợ lý không giải thích được các đánh đổi.

---

## 2. Bảng chấm điểm so sánh

Thang 10, chủ quan, chấm trên **kết quả cuối** của từng hội thoại.

| Tiêu chí | KLTN | ChatGPT | Gemini | Ghi chú ngắn |
|---|---:|---:|---:|---|
| 1. Hiểu yêu cầu, ngữ cảnh, cá nhân hóa | 5 | **8.5** | 8 | KLTN tận dụng được ngữ cảnh tháng 12 từ các lượt hỏi trước, nhưng không lưu thông tin về bé |
| 2. Địa điểm, cung đường, giờ giấc, nghỉ ngơi | 4 | **7.5** | 7 | KLTN có số liệu định tuyến thật nhưng đi ngược đường, ăn trưa 16:05 và về lúc 20:14 |
| 3. Độ chính xác, đầy đủ của chi phí | 5 | 7 | 7 | KLTN có công thức minh bạch nhưng tính sai số đêm và số phòng, lại báo "trong ngân sách" |
| 4. Phù hợp từng thành viên, nhất là trẻ nhỏ | 3 | **8.5** | 6.5 | Gemini vẫn gợi ý chở bé 4 tuổi bằng xe máy qua đèo vào mùa đông |
| 5. Trải nghiệm, văn hóa, săn mây, tính khả thi | 4 | 7 | **8** | Gemini có vòng tuyến và trải nghiệm văn hóa tốt nhất, nhưng ngày 2 và ngày 3 hơi quá tải |
| 6. Chủ động tư vấn, giải thích, dự phòng | 3 | **8.5** | 7 | KLTN không đưa phương án B, không nói lý do bỏ Lũng Cú |
| 7. Trình bày, timeline, bản đồ, UX | **7.5** | **8** | 6 | Chỉ KLTN có bản đồ và timeline kiểm chứng; ChatGPT có bảng tính ngân sách và checklist |
| 8. Kiểm chứng và minh bạch số liệu (bổ sung) | **7.5** | 6.5 | 5 | Gemini nêu nhiều chi tiết cụ thể nhưng chưa được kiểm chứng |

---

## 3. Đánh giá chi tiết theo tiêu chí

### 3.1 Hiểu yêu cầu, ngữ cảnh, cá nhân hóa

**KLTN**
- ✅ Tự chọn ngày 4–8/12, khớp với các lượt hỏi tháng 12 trước đó. Hiểu "5 ngày tính cả di chuyển" là 3 ngày tham quan cộng 2 ngày đi/về. Chọn ô tô với lý do có bé nhỏ.
- ❌ `requirement.companions = null`, `mobilityConstraints = null`, `travelers = 3`. Bé 4 tuổi chỉ được đếm như một người lớn.
- ❌ `pace = PACKED`, `interests = [NATURE, ADVENTURE, CULTURE_HISTORY, ETHNIC_VILLAGES]`. `ADVENTURE` đến từ giá trị mặc định chứ khách không yêu cầu. "Săn mây" không được ánh xạ thành thứ gì có thể lập lịch.
- ❌ Khách nói "nhà anh ở 1 phòng thôi". Trợ lý xác nhận "em sẽ tính 1 phòng", nhưng bảng chi phí vẫn ghi "2 đêm × 2 phòng" vì `tripInfo` không có trường để lưu ý này. Trợ lý đã thừa nhận chỗ chưa khớp, điều đó đáng ghi nhận.
- ❌ Hỏi lại "tự lái hay có tài xế" dù đã chọn tự lái và `rentalTier = CAR_SELF_DRIVE` đã được ghi. Như vậy là vi phạm luật "không hỏi xác nhận lại" của chính lời nhắc hệ thống.

**ChatGPT:** hiểu đủ các ý, đặt "nhịp vừa phải, linh hoạt theo bé" làm nguyên tắc, chủ động loại các cung trekking và nói rõ lý do. Có **hỏi ngày đi** để tối ưu săn mây và chợ phiên.

**Gemini:** hiểu đủ các ý, đưa ra 2 phương án xe (ô tô và xe máy), hỏi ngày đi để canh chợ phiên. Tuy nhiên đề xuất "phương án B xe máy" cho bé 4 tuổi là thiếu nhạy cảm về an toàn.

### 3.2 Địa điểm, cung đường, giờ giấc, nghỉ ngơi

**KLTN** (lịch bản v1; các giờ dưới đây lấy từ `data-timeline`):

| Ngày | Diễn biến | Vấn đề |
|---|---|---|
| 1 (5/12) | Xuất phát 07:00 → Cổng trời 08:15 → Núi Đôi → Nặm Đăm 10:20–12:20 → lái 2 giờ 9 phút → Sủng Là 15:05–16:05 → **"nghỉ trưa" 16:05–17:05** → nhận phòng ở Yên Minh khoảng 16:43 | Bé nhịn từ sáng tới 16:05. Giờ nhận phòng nằm trong khung ăn trưa. Timeline ghi "nghỉ đêm khu vực Sủng Là" nhưng chỗ nghỉ gợi ý lại ở Yên Minh, **lùi 21,6 km** |
| 2 (CN 6/12) | Lái 56,5 km thẳng tới Mã Pì Lèng (đi ngang qua Sà Phìn và Đồng Văn) → quay lại phố cổ Đồng Văn 12:35 → quay lại Dinh họ Vương (Sà Phìn) → ngủ ở Sà Phìn | Đi ngược đường. Hôm đó là Chủ nhật nhưng không xếp chợ phiên buổi sáng |
| 3 (7/12) | Pả Vi Thượng (khu **hiking**) → Sông Nho Quế 10:00–13:00 → ăn trưa → "Thị trấn Mèo Vạc" 60 phút → lái 149 km (4 giờ 3 phút + 30 phút nghỉ) → **20:14** về TP Hà Giang | Khoảng 3 giờ lái đèo sau khi trời tối (đầu tháng 12, trời tối khoảng 17:15). Ban đầu còn nối với xe khách đêm lúc 21:00 |

- ❌ **Bỏ Cột cờ Lũng Cú** (cảnh báo `STOPS_DROPPED`) và Rừng thông Yên Minh, rồi lại **thêm Pả Vi Thượng** (`STOPS_ADDED`) để lấp thời gian trống.
- ❌ Cảnh báo `LODGING_LEGS_NOT_INCLUDED`: quãng đường ra vào chỗ nghỉ không được tính vào giờ.
- ✅ Thời gian và quãng đường mỗi chặng đều được định tuyến và kiểm chứng (`VERIFIED`, Google Maps), có cộng thêm giờ dừng nghỉ và chụp ảnh.

**ChatGPT:** ngủ 2 đêm liền ở Đồng Văn, cách này rất hợp với trẻ nhỏ. Ngày 2 đi đúng chiều Quản Bạ → Yên Minh → Thẩm Mã → Sủng Là → Dinh Vương → Đồng Văn. Ngày 3 tập trung quanh Lũng Cú và Mã Pì Lèng, có ghi rõ "bỏ thuyền nếu bé mệt" và không chạy xe lúc trời tối.
- Hạn chế: ngày 4 quay lại đúng QL4C (lặp đường). Ngày 5 dành trọn cho xe khách, có thể coi là lãng phí, nhưng ChatGPT đã giải thích đây là đánh đổi có chủ đích. Giờ giấc được ước lượng thủ công, không định tuyến; ngày 3 khá sát giờ.

**Gemini:** đi vòng Quản Bạ → Lô Lô Chải → Đồng Văn → Mèo Vạc → Du Già → Hà Giang, **không lặp đường**, ngủ ở bản làng. Đây là thiết kế tuyến tốt nhất trong ba hệ thống.
- Hạn chế: ngày 2 có hơn 6 điểm dừng và tới nơi lúc 17:30, trái với chính lời khuyên "tới trước 17:30". Ngày 3 đi thuyền lúc 15:00 rồi mới về Pả Vi lúc 17:00, trong khi trời đã chập choạng. Cung Mèo Vạc – Du Già hẹp và dốc, nhưng được mô tả là "đường đẹp, vắng xe" mà không cảnh báo người tự lái. Gemini tự nói mỗi ngày đi khoảng 70–110 km nhưng ngày 2 dài hơn thế.

### 3.3 Độ chính xác, đầy đủ của bảng chi phí

**KLTN:** tổng 9.912.600đ, ghi "Trong ngân sách".

| Khoản | KLTN | Đánh giá |
|---|---|---|
| Xăng | 408 km × 8 L/100 km × 18.750đ (Petrolimex ngày 26/11) | ✅ Minh bạch nhất trong ba hệ thống |
| Xe khách | 325.000đ × 2 chiều × 3 người | ⚠️ Tính đủ vé cho bé (thận trọng là hợp lý) nhưng không nói rõ đây là giả định |
| Thuê ô tô | 3 ngày × 900.000đ | ⚠️ Không có tiền cọc, ghế trẻ em, phí gửi xe |
| Lưu trú | **2 đêm × 2 phòng** × 450.000đ | ❌ Sai cả số đêm lẫn số phòng (xem bên dưới) |
| Ăn uống | 5 ngày × 3 người × 190.000đ | ⚠️ Tính bé như người lớn, không ghi giả định |
| Vé tham quan, thuyền | **Không có dòng nào** | ❌ Dinh Vương, thuyền Nho Quế… thiếu giá nên bị bỏ qua lặng lẽ |
| Dự phòng | Không có | ❌ |

- Sau khi khách đổi sang xe 03:30 (tới nơi khoảng 10:00 ngày 4/12) và xe về lúc 20:00 ngày 8/12, thực tế cần khoảng **4 đêm** (4, 5, 6, 7/12), nhưng bảng chi phí vẫn ghi 2 đêm. Ngày 4/12 sau 10:00 và cả ngày 8/12 không có hoạt động nào, cũng không có chỗ ở.
- Kết luận "trong ngân sách" vì thế là **sai về bản chất**. Nếu tính 4 đêm × 1 phòng gia đình, thêm vé tham quan, thuyền và dự phòng, tổng nhiều khả năng vượt 10 triệu.

**ChatGPT:** liệt kê đủ khoản, có ghế an toàn cho bé và 500k dự phòng, có bảng tính tương tác. Nhưng tiền ăn 360k/ngày cho cả nhà là quá thấp, tổng "vừa khít 10.000.000đ" trông giống được ép cho khớp, và bảng tính tương tác ra 10,2 triệu ("vượt 200k") lệch với bảng chính. Khoản 500k cho vé và trải nghiệm có lẽ không đủ nếu đi thuyền Nho Quế (ChatGPT tự nêu giá 300–470k).

**Gemini:** so sánh hai phương án (xe máy khoảng 8,05 triệu, ô tô khoảng 11,3 triệu), **nói thẳng phương án ô tô vượt ngân sách** và đề xuất cách giảm về khoảng 9,7 triệu. Tiền ăn 550–600k/ngày là thực tế. Thiếu khoản dự phòng và ghế trẻ em. Hai chi tiết "cabin đôi, bé không mất vé" và "xe điện lên Lũng Cú" cần kiểm chứng.

### 3.4 Mức phù hợp với từng thành viên (trẻ 4 tuổi)

| Yếu tố | KLTN | ChatGPT | Gemini |
|---|---|---|---|
| Nhịp và độ dài ngày | PACKED, tới 18:00, 10 điểm trong 3 ngày | Vừa phải, nghỉ trưa có giờ cho bé ngủ | Dày, ngày 2 và 3 kín lịch |
| Ăn trưa đúng giờ | ❌ 16:05 ở ngày 1 | ✅ 11:30–13:00 | ✅ |
| Hạn chế đổi chỗ ngủ | ❌ đổi chỗ mỗi đêm | ✅ 2 đêm liền ở Đồng Văn | ❌ 4 đêm 4 nơi |
| Tránh hoạt động nặng | ❌ thêm khu hiking | ✅ chủ động loại trekking | ⚠️ có tắm lá thuốc, thuyền |
| An toàn đường đèo | ❌ lái đêm 3 giờ | ✅ nghỉ sau mỗi 60–90 phút, không chạy lúc tối | ⚠️ gợi ý xe máy |
| Đồ dùng và món ăn cho bé | ❌ không có | ✅ checklist, món nên và không nên cho bé ăn, ghế an toàn | ✅ thuốc say xe, đồ ấm |

### 3.5 Trải nghiệm, văn hóa, săn mây, tính khả thi

- **Săn mây:** KLTN **không có khung bình minh nào**. Các điểm đầu ngày rơi vào khoảng 08:15–09:35. Chính câu trả lời hỏi đáp trước đó của KLTN còn khuyên ghé Cổng trời lúc 8:30–11:00 "khi sương đã tan", tức là ngược với mục đích săn mây. ChatGPT có khung 06:00–07:00 và nói rõ khả năng thấy mây phụ thuộc ngày đi. Gemini xếp săn mây sáng sớm ở nơi ngủ mỗi ngày, đây là thiết kế đúng.
- **Văn hóa:** KLTN chỉ có Nặm Đăm, Sủng Là, Dinh Vương, phố cổ; thiếu Lô Lô Chải, Lũng Cú, chợ phiên Chủ nhật (dù ngày 6/12 là Chủ nhật) và hợp tác xã dệt lanh. Gemini phong phú nhất (Dao, Mông, Lô Lô, Tày; dệt lanh Lùng Tám).
- **Khả thi:** KLTN có số liệu định tuyến nhưng lịch tổng thể vẫn không khả thi với trẻ nhỏ (ăn trưa muộn, lái đêm, các chặng không khớp). ChatGPT khả thi nhất. Gemini khả thi nhưng tham.

### 3.6 Chủ động tư vấn, giải thích, phương án dự phòng

- KLTN: lời văn tối đa 3 câu, không nói vì sao bỏ Lũng Cú hay thêm Pả Vi Thượng, không có phương án B khi mưa, sương dày hoặc bé mệt, không có checklist. Câu hỏi cuối lượt là hỏi lại thông tin đã có.
- ChatGPT: giải thích từng lựa chọn (2 đêm ở Đồng Văn, bỏ Hoàng Su Phì và Chiêu Lầu Thi), có phương án B cho thuyền, gợi ý khởi hành thứ Sáu để trúng chợ phiên, khuyên thuê tài xế nếu chưa quen đường đèo.
- Gemini: có mẹo đi xe đêm để vừa ngân sách, so sánh hai phương án xe, đưa lưu ý cho bé. Ít phương án B theo thời tiết.

### 3.7 Trình bày, timeline, bản đồ, UX

- ✅ KLTN: panel lịch theo ngày, ngày đi và ngày về hiển thị riêng, bản đồ tuyến từng ngày, thẻ chi phí có công thức, gợi ý chỗ nghỉ và quán ăn kèm khoảng cách, nút "Lưu chuyến". Đây là lợi thế sản phẩm rõ ràng.
- ❌ KLTN: phần mô tả điểm là đoạn bách khoa dài (Cổng trời dài khoảng 1.000 ký tự) thay vì nói "vì sao điểm này hợp với nhà anh". Có nhãn kiểu nội bộ ("Nghỉ trưa muộn (lịch liên tục qua trưa)"), "Thị trấn Mèo Vạc" được xếp như một điểm tham quan 60 phút, và vẫn hiện "Kiểm tra 5/5" khi dữ liệu mâu thuẫn. Người dùng không thấy hồ sơ đoàn (bé 4 tuổi, 1 phòng) ở đâu trên giao diện.
- ChatGPT: kiểu báo cáo với bảng, bảng tính ngân sách, checklist tick được, điểm tự chấm có nói rõ là chủ quan, nhưng không có bản đồ.
- Gemini: chủ yếu là văn bản và link Google Maps.

### 3.8 Những điểm bất hợp lý của ChatGPT và Gemini (không coi là đáp án chuẩn)

| Hệ thống | Điểm bất hợp lý hoặc chưa kiểm chứng |
|---|---|
| ChatGPT | Tiền ăn 360k/ngày cho 3 người là thấp. Tổng vừa khít 10 triệu, bảng tính tương tác 10,2 triệu, hai con số lệch nhau. Ngày 4 lặp QL4C. Ngày 5 chỉ đi xe. Ngày hiệu lực của quy định ghế trẻ em cần kiểm chứng lại với văn bản luật. Vị trí săn mây ngày 4 mơ hồ ("khu vực lưu trú"). |
| Gemini | Phương án xe máy cho bé 4 tuổi vào mùa đông. Cung Mèo Vạc – Du Già được mô tả quá tích cực. Hai chi tiết "xe điện lên Lũng Cú" và "cabin đôi, bé không mất vé" chưa kiểm chứng. "Biển mây lúc 16:00 ở Cổng trời" khó xảy ra. Ngày 2 quá tải và tới nơi lúc 17:30. Gợi ý tắm lá thuốc cho trẻ 4 tuổi mà không có cảnh báo. Nêu nhiều tên cơ sở kinh doanh cụ thể chưa kiểm chứng. Thiếu dự phòng. |
| Cả hai | Không định tuyến thật, giờ giấc chỉ ước lượng. Không lưu thành chuyến được. Không có cơ chế kiểm tra tất định. |

---

## 4. Danh sách lỗi của KLTN kèm bằng chứng

| # | Lỗi | Bằng chứng (dữ liệu hội thoại) | Mức |
|---|---|---|---|
| E1 | Không ghi nhận trẻ em hay ràng buộc thành viên | `requirement.companions=null`, `mobilityConstraints=null`; check `MOBILITY: PASS` | Cao |
| E2 | Nhịp dồn và thêm hoạt động không hợp | `pace=PACKED`; `STOPS_ADDED: Pả Vi Thượng` (hiking) | Cao |
| E3 | Bỏ điểm nổi bật, lấp bằng điểm phụ | `STOPS_DROPPED: Rừng thông Yên Minh, Cột cờ Lũng Cú` | Cao |
| E4 | Ăn trưa sai giờ, chồng giờ nhận phòng | `d1-lunch 965–1025` (16:05–17:05), nhận phòng khoảng 16:43 | Cao |
| E5 | Lái xe sau khi trời tối, ngày cuối quá dài | `RETURN_DEADLINE_MISSED 20:14`; chặng về 149 km, 243 phút | Cao |
| E6 | Lịch không khớp chặng xe khách | Xe tới lúc 10:00 ngày 4/12 nhưng ngày 1 (5/12) xuất phát 07:00; ngày 4/12 và 8/12 trống; xe về 20:00 | Cao |
| E7 | Sai số đêm và số phòng | `2 đêm × 2 phòng`, trong khi cần khoảng 4 đêm × 1 phòng | Cao |
| E8 | Thiếu khoản chi mà vẫn báo trong ngân sách | Không có dòng vé, thuyền, dự phòng, ghế trẻ em; `withinCap=true` | Cao |
| E9 | Đi ngược đường ở ngày 2 | Sủng Là → Mã Pì Lèng → Đồng Văn → Sà Phìn | Trung bình |
| E10 | Điểm ngủ không khớp chỗ nghỉ gợi ý | "Nghỉ đêm khu vực Sủng Là" nhưng gợi ý chỗ nghỉ ở Yên Minh (lùi 21,6 km); `LODGING_LEGS_NOT_INCLUDED` | Trung bình |
| E11 | Không có săn mây, không có chợ phiên | Không có khung bình minh nào; CN 6/12 không xếp chợ | Trung bình |
| E12 | Hỏi lại điều đã biết, 2 lượt không có lịch mới | Hỏi "tự lái hay tài xế"; hỏi "ngày đầu đi nhẹ hay nghỉ" thay vì lập lại lịch | Trung bình |
| E13 | Không giải thích đánh đổi, không có phương án B | Lời văn ≤ 3 câu, không nhắc Lũng Cú | Trung bình |

---

## 5. Truy nguyên nhân gốc trong code

| Lỗi | Nguyên nhân | Vị trí |
|---|---|---|
| E1 | `tripInfoSchema` không có trường thành viên, độ tuổi, ràng buộc, phòng hay ngân sách. `proposeItinerary` dựng requirement chỉ từ `startDate, durationDays, transport, interests, pace, journey`, nên các trường `companions` và `mobilityConstraints` mà contract requirement **đã hỗ trợ** (có cả `YOUNG_CHILDREN`, `SENIORS`, `MOTION_SICKNESS`) không bao giờ được truyền vào | [tripsage-chat-context.ts:48](../../apps/web/src/modules/tripsage-chat/tripsage-chat-context.ts#L48), [tripsage-chat-tools.ts:1529](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L1529), [trip-requirement-contract.ts:45](../../apps/web/src/modules/trip-requirement/trip-requirement-contract.ts#L45) |
| E1 | Validator chỉ báo `MOBILITY` thiếu dữ liệu khi `mobilityConstraints` có giá trị. Requirement null thì `MOBILITY` mặc nhiên PASS | [planner-validator.ts:53](../../apps/web/src/modules/trip-planner/planner-validator.ts#L53) |
| E1, E2 | Đã có bộ nhận diện trẻ em (`hasYoungChildSignal`) và cờ `gentleFamily`, nhưng cờ này **chỉ** ảnh hưởng tới việc chọn đêm nghỉ và chế độ giãn lịch khi thêm ngày. Nó không đổi nhịp, giờ kết thúc ngày, việc tự lấp điểm hay bộ lọc hoạt động | [tripsage-relax-signals.ts](../../apps/web/src/modules/tripsage-chat/tripsage-relax-signals.ts), [tripsage-chat-tools.ts:1703-1725](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L1703) |
| E2 | Mặc định `pace: "PACKED"` (ADR-46) và `interests: ["NATURE","ADVENTURE"]`. Lời nhắc hệ thống dặn "Không hỏi nhịp đi" và "Chọn đủ các điểm đáng đi". Ở lần lập lịch đầu, `fill = true` | [tripsage-chat-context.ts:90-91](../../apps/web/src/modules/tripsage-chat/tripsage-chat-context.ts#L90), [tripsage-chat-service.ts:82](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L82), [tripsage-chat-tools.ts:1725](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L1725) |
| E2, E3 | Điểm nổi bật được xác định bằng `FEATURED_NAMES` so theo chuỗi con trong tên: `"pa vi"` khớp cả Pả Vi Thượng (hiking). Không có cột độ ưu tiên hay mức phù hợp trong dữ liệu. Khi lấp điểm, hệ thống không kiểm tra điểm nổi bật nào vừa bị bỏ | [planner-candidates.ts:84](../../apps/web/src/modules/trip-planner/planner-candidates.ts#L84) |
| E4 | Bữa trưa không phải là khung bắt buộc trong bộ xếp lịch. Timeline suy ra bữa trưa từ khoảng trống, không có khoảng trống thì rơi về nhánh "trưa muộn sau điểm cuối". Validator không có kiểm tra bữa ăn | [tripsage-timeline.ts:215-226](../../apps/web/src/modules/tripsage-chat/tripsage-timeline.ts#L215), [tripsage-timeline.ts:291-301](../../apps/web/src/modules/tripsage-chat/tripsage-timeline.ts#L291) |
| E5 | Validator không có kiểm tra giờ trời tối hay tổng giờ lái xe trong ngày. Giờ về muộn chỉ là gợi ý mềm, và lời nhắc hệ thống còn cấm "gạ thêm ngày" | [tripsage-chat-service.ts:75](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L75), [tripsage-chat-tools.ts:1946](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L1946) |
| E6 | `planAccessLeg` chỉ phát ra chặng mới, nới rộng `tripStart/End` và đồng bộ chi phí. Nó **không** đặt lại giờ xuất phát ngày 1 theo giờ xe tới, không đặt hạn chót ngày cuối theo giờ xe về, và không đánh dấu lịch đã cũ. `changesItinerary` chỉ xét `transport, durationDays, startDate` | [tripsage-chat-tools.ts:2336-2370](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L2336), [tripsage-chat-context.ts:117](../../apps/web/src/modules/tripsage-chat/tripsage-chat-context.ts#L117) |
| E7 | Hàm `isDirectionOvernight` coi xe khởi hành trước 04:00 là "xe đêm", nên trừ đi đêm của ngày tới nơi, trong khi xe 03:30 tới lúc 10:00 vẫn cần chỗ ngủ tối hôm đó. Số phòng cố định là `ceil(travelers/2)`, không có ghép phòng gia đình hay trẻ ngủ chung | [tripsage-cost.ts:195-207](../../apps/web/src/modules/tripsage-chat/tripsage-cost.ts#L195), [tripsage-cost.ts:325](../../apps/web/src/modules/tripsage-chat/tripsage-cost.ts#L325) |
| E8 | Vé tham quan chỉ được cộng khi điểm đã có giá. Điểm chưa có giá bị bỏ qua mà không đánh dấu bảng chi phí là chưa đầy đủ. Không có dòng dự phòng hay hoạt động phụ (thuyền) | [tripsage-cost.ts:369-378](../../apps/web/src/modules/tripsage-chat/tripsage-cost.ts#L369) |
| E9 | Thứ tự điểm tính bằng khoảng cách đường chim bay, có cộng thưởng theo sở thích (mỗi điểm sở thích tương đương 5 km), rồi chạy 2-opt. Không dùng ma trận thời gian đường thật đã cache (`DestinationTravelTime`) và không có khái niệm hành lang tuyến | [planner-order.ts:33-81](../../apps/web/src/modules/trip-planner/planner-order.ts#L33), xem thêm tài liệu 17 §1 |
| E10 | Đêm nghỉ được neo vào điểm tham quan cuối ngày chứ không vào thị trấn có chỗ ngủ. Quãng ra vào chỗ nghỉ không tính vào lịch | Cảnh báo `LODGING_LEGS_NOT_INCLUDED`, xem tài liệu 17 §0 |
| E11 | `bestVisitTime` và `visitNotes` đã được nạp vào `PlannerCandidate` nhưng chỉ dùng cho hỏi đáp (`getDestinationInfo`); bộ xếp lịch bỏ qua. Không có khái niệm trải nghiệm gắn với giờ trong ngày (bình minh, chợ phiên). Danh sách sở thích không có gì tương ứng với săn mây | [planner-candidates.ts:20-21](../../apps/web/src/modules/trip-planner/planner-candidates.ts#L20), [tripsage-chat-tools.ts:1248](../../apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts#L1248) |
| E12 | Luật "không hỏi lại" chỉ nằm trong lời nhắc, không có lớp chặn tất định. Lời nhắc ưu tiên "hỏi đúng 1 câu" hơn là "lập lại lịch ngay" khi thông tin đầu vào đổi | [tripsage-chat-service.ts:72](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L72) |
| E13 | Lời nhắc giới hạn lời văn ở 3 câu, cảnh báo kiểm tra ở 1 câu, và cấm nói "hệ thống đã lược". Phần ghi chú của tool có liệt kê điểm đã thêm nhưng không liệt kê điểm bị bỏ để trợ lý giải thích | [tripsage-chat-service.ts:53](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L53), [:68](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L68), [:75](../../apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts#L75) |

Lưu ý về skill: `assistant-agent-v2/skills/travel-planning.ts` có chính sách tốt hơn ("pace prioritizes visit time over maximum stops", "mobility changes require re-evaluation"), nhưng trang `/assistant` đang chạy luồng `tripsage-chat` (`/api/ai/chat`), nên các chính sách này **không có hiệu lực** ở ca này. Không nên vá thêm vào lời nhắc. Các chính sách nên được đặt trong module server, dùng chung cho cả hai luồng.

---

## 6. Đề xuất cải tiến (tổng quát, tận dụng kiến trúc hiện có)

Nguyên tắc chung:
1. **Sự thật về khách đi vào trạng thái có cấu trúc.** Mô hình AI có nhiệm vụ trích xuất; trạng thái đó là nguồn sự thật.
2. **Chính sách lập lịch là hàm tất định của hồ sơ đoàn.** Không viết luật riêng cho Hà Giang hay cho ca này.
3. **Validator kiểm chất lượng trải nghiệm, không chỉ kiểm tính hợp lệ.** Thiếu dữ liệu thì không được tính là đạt.
4. **Thay đổi đầu vào thì lịch, chặng tiếp cận và chi phí được tính lại cùng nhau.**
5. **Trợ lý giải thích đánh đổi bằng ngôn ngữ tự nhiên**, dựa trên dữ liệu có cấu trúc do server cung cấp.

### P0 — Đúng và nhất quán (làm trước)

**P0-1. Hồ sơ đoàn (party profile)** ⚖️
- Mở rộng `tripInfoSchema` thêm các trường sau, tất cả đều không bắt buộc:
  - `party: { adults, children: [{ age }], seniors }`
  - `mobilityConstraints` (dùng lại `MOBILITY_CONSTRAINT_VALUES`)
  - `roomPlan: { rooms?: number, familyRoom?: boolean }`
  - `budget: { capVnd?, style?: "SAVING" | "BALANCED" | "COMFORT" }`
- Ghi bằng `recordTripInfo`. Thêm lớp trích xuất tất định làm lưới an toàn: mở rộng `hasYoungChildSignal` để trả về cả tuổi, phát hiện "1 phòng", "tiết kiệm", "ngân sách tối đa".
- Truyền `companions` và `mobilityConstraints` vào `tripRequirementInputSchema` (hai trường này đã có sẵn). Khi lưu chuyến, ánh xạ vào các trường requirement hiện có, không cần đổi cơ sở dữ liệu nếu requirement đã lưu `companions` và `mobilityConstraints`; cần kiểm tra lại adapter lưu chuyến.
- Áp dụng chung cho mọi đối tượng: người cao tuổi, người say xe, đoàn đông, đi một mình.

**P0-2. Hàm `derivePlanningPolicy(profile, transport, season)`** đặt trong `trip-planner` (hàm thuần, có test). Hàm trả về:
- `pace`: chỉ mặc định `PACKED` khi đoàn toàn người lớn và không có ràng buộc. Có trẻ dưới 6 tuổi hoặc người cao tuổi thì dùng `RELAXED`. Cần sửa ADR-46 ⚖️.
- `fill` (bật hoặc tắt việc tự lấp điểm), số điểm tối đa mỗi ngày.
- `maxDailyDriveMinutes`, `maxLegMinutes`, số phút giữa hai lần dừng nghỉ.
- `lunchWindow` (ví dụ 11:00–13:00 cho trẻ nhỏ, 11:00–13:30 cho người lớn).
- `arriveBeforeMinute` = giờ mặt trời lặn trừ một khoảng đệm. Giờ mặt trời lặn lấy từ dịch vụ thời tiết đã có; nếu không có thì dùng bảng theo mùa.
- `excludedExperienceTags` (ví dụ `HIKE_STEEP`, `LONG_STAIRS` khi có trẻ nhỏ hoặc người già).
- `preferStayCount` (ngủ nhiều đêm liền một chỗ khi có trẻ nhỏ).
- Bỏ `ADVENTURE` khỏi sở thích mặc định. Khi không rõ sở thích thì để trống, không gán sẵn.

**P0-3. Bữa trưa là khung bắt buộc trong `schedulePlannerDays`.** Đặt chỗ cho bữa trưa trong `lunchWindow` trước khi xếp điểm. Bỏ nhánh "trưa muộn sau điểm cuối" ở `tripsage-timeline.ts`, hoặc để nhánh đó sinh ra VIOLATION.

**P0-4. Mở rộng Constraint Validator** (vẫn giữ trạng thái `PASS`, `VIOLATION` hoặc `INSUFFICIENT_DATA`):
- `MEAL_WINDOW`: bữa trưa nằm ngoài `lunchWindow` của hồ sơ.
- `DAYLIGHT`: tới chỗ nghỉ sau `arriveBeforeMinute`.
- `DAILY_DRIVE`: tổng thời gian lái trong ngày hoặc một chặng đơn vượt ngưỡng của hồ sơ.
- `ACCESS_LEG_FIT`: giờ bắt đầu ngày 1 phải từ giờ xe tới cộng thời gian nhận xe trở đi; giờ kết thúc ngày cuối phải trước giờ xe về trừ khoảng đệm; mỗi ngày có ngủ thì phải có chỗ ở.
- `OVERNIGHT_FIT`: đêm nghỉ phải ở thị trấn có chỗ ngủ, và quãng ra vào chỗ nghỉ phải được tính.
- `PROFILE_FIT`: thẻ trải nghiệm của điểm có xung đột với hồ sơ đoàn không. Điểm chưa có thẻ thì `INSUFFICIENT_DATA`, **không PASS**.
- Sửa `MOBILITY`: khi hồ sơ có trẻ em hoặc người già mà dữ liệu điểm chưa đủ thì phải là `INSUFFICIENT_DATA`.

**P0-5. Lan truyền trạng thái và tính lại một lần trong cùng lượt**
- `planAccessLeg` suy ra `departureMinute` ngày 1 từ giờ tới (cộng khoảng 60–90 phút để nhận xe và ăn uống) và `returnDeadlineMinute` ngày cuối từ giờ xe về (trừ khoảng 90 phút). Nếu xe tới trước trưa thì ngày tới nơi được tính là **nửa ngày tham quan**, không bỏ trống.
- Mở rộng `changesItinerary` để xét thêm giờ xuất phát, giờ về, chặng tiếp cận, hồ sơ đoàn và số phòng. Khi lịch đã cũ, server tự gọi lại bộ xếp lịch với cùng danh sách điểm, hoặc tool trả `STALE_ITINERARY` để buộc mô hình gọi `proposeItinerary` trong lượt đó.
- Khi lịch đã cũ, không được hiện "Trong ngân sách" hay "Kiểm tra 5/5".

**P0-6. Sửa và bổ sung cách tính chi phí**
- Sửa `isDirectionOvernight` theo hướng đi: chiều đi chỉ được trừ đêm khi **giờ tới nơi** rơi vào sáng hôm sau của một chuyến khởi hành buổi tối. Chuyến tới nơi ban ngày vẫn cần chỗ ngủ đêm đó. Thêm test cho các mốc 03:30, 21:00 và 07:00.
- Tính số phòng từ `roomPlan` và độ tuổi trẻ (ví dụ trẻ dưới 6 tuổi ngủ chung giường), có ghi giả định.
- Vé tham quan: điểm thiếu giá thì đưa vào `missingItems` và bật `isIncomplete`, rồi hiển thị "Chưa đủ giá" thay vì "Trong ngân sách".
- Hoạt động phụ có giá trong `visitNotes` hoặc tài liệu đã duyệt (thuyền, xe điện) thì thêm thành dòng chi phí khi lịch có hoạt động đó.
- Thêm dòng dự phòng theo `budget.style`, ví dụ 5–10% ⚖️. Ghế trẻ em và tiền cọc xe ghi ở phần giả định.
- Tiền ăn của trẻ: dùng hệ số có ghi giả định, hoặc giữ tính đủ suất nhưng phải nói rõ.

### P1 — Chất lượng hành trình

**P1-7. Thứ tự tuyến dùng thời gian đường thật.** Trong `orderPlannerCandidates`, dùng ma trận `DestinationTravelTime` đã cache, chỉ dùng khoảng cách đường chim bay khi thiếu dữ liệu. Thêm dữ liệu **hành lang và thứ tự vùng** (`Area` kèm thứ tự trên vòng chính) do admin quản lý, để tránh đi ngược đường mà không cần viết cứng tên điểm. Phần này nối tiếp tài liệu 17 §1.2.

**P1-8. Độ ưu tiên và mức phù hợp nằm trong dữ liệu, không nằm trong code** ⚖️ (cần migration)
- Thay `FEATURED_NAMES` bằng cột `priority` (tài liệu 17 §2.3b).
- Thêm `experienceTags` (`CLOUD_SUNRISE`, `BOAT`, `HIKE_STEEP`, `LONG_STAIRS`, `MARKET_DAY`, `CRAFT_WORKSHOP`, `VIEWPOINT_ROADSIDE`…) và `effortLevel`.
- Admin điền qua luồng editorial AI đã có (`editorial/propose`) rồi người duyệt xác nhận.
- Luật cắt và lấp điểm: luôn bỏ điểm ưu tiên thấp trước, **không bao giờ lấp thêm điểm khi vừa bỏ một điểm ưu tiên cao**, và không tự thêm điểm có thẻ bị hồ sơ loại.

**P1-9. Trải nghiệm gắn với thời điểm**
- Cấu trúc hóa `bestVisitTime` thành `visitWindows` (`SUNRISE`, `MORNING`, `MIDDAY`, `AFTERNOON`, `SUNSET`) qua luồng editorial.
- Bộ xếp lịch hỗ trợ "khung bình minh" ở nơi ngủ hoặc ở điểm ngắm gần đó vào sáng hôm sau, khi khách muốn săn mây và lịch mùa (tài liệu đã duyệt) cùng dự báo thời tiết cho thấy phù hợp. `planner-weather-preference.ts` đã có sẵn để dùng.
- Phiên chợ hoặc sự kiện theo thứ trong tuần được lưu như lịch hoạt động (tương tự `OpeningDay`) và được ưu tiên xếp vào buổi sáng đúng ngày.
- Thêm `desiredExperiences` vào `tripInfo` để ghi các mong muốn không nằm trong danh sách sở thích (săn mây, chợ phiên, thủ công…) và ánh xạ sang `experienceTags` ⚖️.

**P1-10. Bản tóm tắt lập lịch có cấu trúc do server trả về cho mô hình**
- Kết quả `proposeItinerary` kèm `planningBrief` gồm: điểm nhấn từng ngày, **điểm đã bỏ kèm lý do**, điểm đã thêm, các vi phạm và phương án xử lý, và **phương án B cho từng ngày** (điểm có thể bỏ khi bé mệt hoặc trời mưa, phương án ngắm tại chỗ thay cho đi thuyền).
- Sửa lời nhắc ở `tripsage-chat-service.ts:53/68/75`: cho phép mỗi ngày một câu, có mục "Vì sao chọn" và "Nếu thời tiết xấu hoặc bé mệt". Vẫn cấm thuật ngữ nội bộ nhưng **bắt buộc nêu đánh đổi** bằng lời tự nhiên, ví dụ: "Lũng Cú chưa xếp vừa, anh muốn đổi Pả Vi lấy Lũng Cú không?".
- Lưu ý theo hồ sơ (đồ cho trẻ, thuốc say xe, đồ chống lạnh) lấy từ `lookupLocalKnowledge` có lọc theo thẻ hồ sơ, không để mô hình tự bịa.

**P1-11. Chặn hỏi lại bằng logic tất định.** Thêm bước kiểm tra trước khi phát `suggestReplies` và câu hỏi: trường nào đã ghi trong `tripInfo` hoặc lựa chọn chi phí thì không được hỏi lại. Thứ tự hỏi theo mức ảnh hưởng tới lịch: ngày đi (ảnh hưởng mùa, chợ, thời tiết) → hồ sơ đoàn → phương tiện → những mục khác.

### P2 — Trải nghiệm người dùng và đánh giá

**P2-12. UI**
- Phần đầu panel có các chip hồ sơ đoàn (2 người lớn, 1 bé 4 tuổi, 1 phòng, trần 10 triệu, tiết kiệm).
- Mỗi ngày có nhãn tổng giờ lái và thanh ánh sáng ban ngày (đánh dấu giờ tới chỗ nghỉ so với giờ mặt trời lặn), có điểm đánh dấu bình minh.
- Ngăn "Điểm chưa xếp được" có nút thêm lại.
- Huy hiệu chi phí có ba trạng thái: "Trong ngân sách", "Vượt", "Chưa đủ giá". Có banner "Lịch cần cập nhật" khi trạng thái đã cũ.
- Mô tả điểm ngắn, nói "vì sao hợp với đoàn", đoạn bách khoa thu vào mục "Xem thêm". Checklist chuẩn bị sinh theo hồ sơ đoàn và mùa.

**P2-13. Bộ đánh giá hồi quy theo nhân vật** (theo mẫu các file `tripsage-*-regression.vitest.test.ts` hiện có)
- Ma trận nhân vật: gia đình có trẻ dưới 6 tuổi; cặp đôi đi xe máy kiểu phượt; người cao tuổi say xe; đoàn 8 người; khách ở TP.HCM bay ra; đi một mình ngân sách thấp; mỗi nhân vật chạy với mùa khô và mùa mưa.
- Kiểm tra tất định: bữa trưa nằm trong khung, tới nơi trước khi trời tối, giờ lái mỗi ngày không vượt ngưỡng, khớp với chặng xe khách, điểm ưu tiên cao được giữ hoặc có giải thích, chi phí đầy đủ, không hỏi lại điều đã biết.
- Thêm phần chấm bằng mô hình ngôn ngữ (LLM-judge) theo 7 tiêu chí ở §2 để theo dõi xu hướng. Phần này không dùng để chặn release.
- Đưa chính hội thoại `06a4bbcf…` vào làm dữ liệu kiểm thử (fixture).

### Thứ tự triển khai gợi ý

| Bước | Nội dung | Ghi chú |
|---|---|---|
| 1 | P0-6 sửa tính đêm, phòng, vé thiếu giá | Nhỏ, độc lập, có test ngay |
| 2 | P0-1 + P0-2 hồ sơ đoàn và chính sách | Cần ADR (thay đổi ADR-46) |
| 3 | P0-3 + P0-4 bữa trưa và các kiểm tra mới | Nối với P0-2 |
| 4 | P0-5 lan truyền trạng thái | Sửa E6, E7 tận gốc |
| 5 | P1-10 + P1-11 giải thích và chặn hỏi lại | Chủ yếu sửa lời nhắc và phần tool trả về |
| 6 | P1-7 → P1-9 tuyến, dữ liệu ưu tiên và thẻ, khung giờ | Cần migration và nhập dữ liệu ở trang admin |
| 7 | P2 | Làm song song với bước 6 |

---

## 7. Những gì KLTN nên giữ và khuếch đại

- Tuyến được định tuyến thật, có số km và số phút. ChatGPT và Gemini chỉ ước lượng.
- Bảng chi phí có công thức và nguồn giá (giá xăng Petrolimex có ngày). Đây là ưu điểm minh bạch hiếm có, chỉ cần bổ sung cho đầy đủ.
- Bộ kiểm tra tất định và luật "thiếu dữ liệu không phải là đạt". Nên mở rộng phạm vi kiểm tra chứ không nới lỏng.
- Trả lời hỏi đáp có căn cứ tài liệu (lịch mùa tháng 12). Nên tận dụng cùng nguồn này cho phần lưu ý trong lịch.
- Lưu thành chuyến và theo dõi trong chuyến đi. Đây là thứ chatbot tổng quát không làm được.

## 8. Giới hạn của phân tích

- Chỉ phân tích một hội thoại cho mỗi hệ thống, và điểm số là chủ quan.
- Giá thị trường (xe khách, thuê xe, phòng) và các tuyên bố của ChatGPT và Gemini (xe điện Lũng Cú, cabin đôi, ngày hiệu lực quy định ghế trẻ em) **chưa được kiểm chứng** trong phân tích này.
- Giờ mặt trời lặn khoảng 17:15 là ước lượng cho đầu tháng 12 ở Hà Giang.
- Chưa đọc hết `planner-route.ts` (`arrangeTripRoute`), nên lý do chính xác khiến Lũng Cú bị bỏ (chia ngày hay khung thời gian) cần debug thêm bằng trace của hội thoại.

## 9. Số liệu trước khi sửa (ticket 01, 2026-11-29)

Đo bằng bộ kiểm thử theo nhân vật `apps/web/src/modules/tripsage-chat/tripsage-persona-harness.vitest.test.ts` trên code tại `ed132c9` (chưa sửa gì). Bộ chạy offline: danh mục 20 điểm Hà Giang dựng sẵn (`__fixtures__/persona-catalog.ts`, tọa độ gần đúng, thời gian đường theo hệ số uốn lượn cố định), lựa chọn điểm theo ngày là thứ một mô hình sẽ gửi, câu hỏi cuối lượt lấy từ hội thoại thật (ca 06a4bbcf) hoặc câu điển hình. Chạy lại: `PERSONA_REPORT=1 npx vitest run --config vitest.config.mts src/modules/tripsage-chat/tripsage-persona-harness.vitest.test.ts`.

Giờ trời tối dùng bảng theo mùa (`planner-daylight.ts`, đầu tháng 12 khoảng 17:16). Khung ăn trưa đo là 11:00–13:30. "Chặng xe khách" ghi ngày đến và ngày về có hoạt động hay không. Ca 06a4bbcf ở đây đã đổi sang xe 03:30 và chuyến về 13:30, cần 4 đêm × 1 phòng.

| Nhân vật | Ngày ăn trưa sai khung | Ngày tới nơi sau khi tối | Giờ lái dài nhất/ngày | Chặng xe khách | Điểm ưu tiên cao bị bỏ không giải thích | Mong muốn chưa đáp ứng | Khung săn mây | Câu hỏi lặp | Đêm × phòng |
|---|---|---|---|---|---|---|---|---|---|
| 06a4bbcf | 1 | 2 | 2h56 | ✗ đến · ✗ về · khớp giờ | 0 | CLOUD_SUNRISE, MARKET_DAY | 0 | 1 | 3 đêm × 2 phòng ✗ |
| family-under6 | 2 | 1 | 8h30 | — | 1 | CLOUD_SUNRISE | 0 | 1 | 3 đêm × 2 phòng ✗ |
| senior-motion-sick | 1 | 1 | 3h03 | ✓ đến · ✓ về · khớp giờ | 2 | 0 | 0 | 1 | 2 đêm × 2 phòng ✓ |
| moto-riders | 3 | 3 | 7h59 | — | 1 | 0 | 0 | 0 | 3 đêm × 2 phòng ✓ |
| budget-couple | 0 | 0 | 3h14 | ✓ đến · ✓ về · khớp giờ | 0 | MARKET_DAY | 0 | 1 | 2 đêm × 1 phòng ✓ |
| group-8 | 0 | 0 | 3h31 | ✓ đến · ✗ về · khớp giờ | 0 | MARKET_DAY | 0 | 1 | 2 đêm × 4 phòng ✓ |
| hcm-flyer | 0 | 0 | 2h16 | ✓ đến · ✓ về · khớp giờ | 0 | CLOUD_SUNRISE | 0 | 1 | 3 đêm × 1 phòng ✓ |

Đọc nhanh: 5/7 kiểu khách có ngày tới nơi sau khi tối hoặc ăn trưa ngoài khung; không kiểu khách nào có khung săn mây; 6/7 có câu hỏi lặp lại điều đã biết; gia đình có trẻ nhỏ bị tính 2 phòng; ca 06a4bbcf thiếu 1 đêm và để trống ngày đến, ngày về.

Phần chấm bằng LLM theo 7 tiêu chí (mục 2) chạy riêng khi đặt `TRIPSAGE_PERSONA_LIVE=1` và `OPENAI_API_KEY`; chỉ để theo dõi xu hướng, không chặn release. Lần đo này chưa chạy phần đó (không gọi mô hình thật trong phiên làm việc).

## 10. Số liệu sau khi sửa và so sánh (ticket 20, 2026-11-29)

Cùng bộ đo ở mục 9, chạy trên nhánh `feat/itinerary-ai-designer` sau ticket 01–19. Ca 06a4bbcf giờ gửi **bản thiết kế ngày** (ADR-59) như một mô hình thiết kế sẽ gửi; sáu kiểu khách còn lại vẫn gửi danh sách id cố định như trước, nên phần cải thiện của chúng đến từ hồ sơ đoàn, chi phí, lọc câu hỏi và lằn ranh, không phải từ thiết kế lại lịch.

| Nhân vật | Ngày ăn trưa sai khung | Ngày tới nơi sau khi tối | Giờ lái dài nhất/ngày | Chặng xe khách | Điểm ưu tiên cao bị bỏ không giải thích | Mong muốn chưa đáp ứng | Khung săn mây | Câu hỏi lặp | Đêm × phòng |
|---|---|---|---|---|---|---|---|---|---|
| 06a4bbcf | 0 | 0 | 2h59 | ✓ đến · ✓ về · khớp giờ | 0 | 0 | 2 | 0 | 4 đêm × 1 phòng ✓ |
| family-under6 | 1 | 1 | 8h07 | — | 0 | CLOUD_SUNRISE | 0 | 0 | 3 đêm × 1 phòng ✓ |
| senior-motion-sick | 0 | 0 | 2h50 | ✓ đến · ✓ về · khớp giờ | 0 | 0 | 0 | 0 | 2 đêm × 2 phòng ✓ |
| moto-riders | 2 | 0 | 6h34 | — | 0 | 0 | 0 | 0 | 3 đêm × 2 phòng ✓ |
| budget-couple | 1 | 0 | 2h33 | ✓ đến · ✓ về · khớp giờ | 0 | MARKET_DAY | 0 | 0 | 2 đêm × 1 phòng ✓ |
| group-8 | 1 | 0 | 2h47 | ✓ đến · ✓ về · khớp giờ | 0 | MARKET_DAY | 0 | 0 | 2 đêm × 4 phòng ✓ |
| hcm-flyer | 0 | 0 | 3h14 | ✓ đến · ✓ về · khớp giờ | 0 | CLOUD_SUNRISE | 0 | 0 | 3 đêm × 1 phòng ✓ |

Trước → sau, cộng cả 7 kiểu khách:

| Chỉ số | Trước | Sau |
|---|---|---|
| Ngày ăn trưa sai khung | 7 | 5 |
| Ngày tới nơi sau khi tối | 7 | 1 |
| Chặng xe khách: ngày đến/về bị bỏ trống | 3 (06a4bbcf ×2, group-8) | 0 |
| Điểm ưu tiên cao bị bỏ không giải thích | 4 | 0 |
| Kiểu khách có mong muốn chưa đáp ứng | 5/7 | 4/7 |
| Khung săn mây (cả bộ) | 0 | 2 |
| Câu hỏi lặp điều đã biết | 6 | 0 |
| Đêm × phòng đúng | 5/7 | 7/7 |

Ca 06a4bbcf đạt đủ các điểm nghiệm thu của spec (test `tripsage-06a4bbcf-regression.vitest.test.ts`): không ăn trưa sau 14:00, không tới nơi sau khi tối, có Lũng Cú, 2 khung săn mây, chợ phiên Đồng Văn đúng CN 6/12, ngày đến và ngày về có hoạt động, 4 đêm × 1 phòng, không hỏi lại "tự lái hay tài xế", nhịp `RELAXED`, requirement có `YOUNG_CHILDREN`.

Giới hạn của lần đo:
- Đo offline bằng danh mục và định tuyến giả lập; lựa chọn của "mô hình" là cố định. Mô hình thật có sửa theo `violations` và theo khung trả lời hay không chưa được đo.
- Phần chấm LLM 7 tiêu chí (so với ChatGPT, Gemini) chưa chạy: cần `TRIPSAGE_PERSONA_LIVE=1` và khóa OpenAI ở máy chạy.
- Các kiểu khách còn ăn trưa muộn hoặc tới nơi muộn là do lựa chọn cố định của bộ đo; với lịch thật, các ngày này sẽ có `violations` và nút "Rút gọn ngày N" / "Giữ, mình đã biết" (ticket 08).
