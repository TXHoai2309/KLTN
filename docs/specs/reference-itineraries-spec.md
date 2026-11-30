# Spec: Lịch trình tham khảo theo chủ đề, khung giờ theo ngày và lưu ý theo mùa/đường đèo

Trạng thái: **đang triển khai** (2026-11-30, nhánh `feat/reference-itineraries`, chưa commit). Q1–Q24 đã chốt; ADR-61 đã ghi vào `docs/decisions.md`. Ticket 08 bị chặn ở bước lưu (cần nơi xuất phát), xem README ticket.
Nguồn ý tưởng: 4 tài liệu Hà Giang chủ dự án cung cấp (tổng hợp tour Hà Giang Loop trên Scribd, bài Thiên Thanh Travel, thuyết minh Phố cổ Đồng Văn, chương tổng quan Hà Giang trên Studocu). Các tài liệu này **chỉ là manh mối**, không dùng làm nguồn trích dẫn hay tài liệu RAG.
Ticket: [.scratch/reference-itineraries](../../.scratch/reference-itineraries/README.md) (12 lát dọc, `ready-for-agent`).
Liên quan: ADR-55 (tuyến và giờ), ADR-58 (chi phí), ADR-59/60 (tạo chuyến qua trợ lý, khóa ngày, giờ bắt đầu Ngày 1), product-spec §Admin.

## Vấn đề

- Người dùng mới không biết bắt đầu từ đâu. Họ cần một lịch mẫu hợp lý để chọn và sao chép, thay vì phải mô tả mọi thứ cho trợ lý.
- Bộ lập lịch chỉ xếp điểm trong khung cố định 08:00–18:00 (`PLANNING_WINDOW`, `planner-engine.ts:12`). Giờ bắt đầu Ngày 1 (ADR-60) vẫn bị kéo về 08:00 (`planner-engine.ts:174`). Vì vậy không lập được lịch "săn mây" lúc bình minh.
- Hệ thống không biết mùa đẹp của điểm đến, và không cảnh báo khi đổ đèo lúc trời tối.
- Trên DB, cả 22 điểm cũ đều có `isOutdoor=false` (đã sửa trên prod ở seed 17 mục A), nên lưu ý "sau hoàng hôn" không bao giờ hiện.

## Quyết định đã chốt

| # | Quyết định |
|---|---|
| Q1 | Lịch tham khảo xem được, có nút **"Dùng làm chuyến của tôi"**. |
| Q2 | Chỉ Admin tạo và sửa, có trạng thái ẩn/hiện. |
| Q3 | Nội dung do nhóm tự viết. Ghi "Nhóm biên soạn; tham khảo: …" và **ngày cập nhật**, không chép nguyên văn mô tả tour. |
| Q4 | Guest xem danh sách và chi tiết. Sao chép thì phải đăng nhập, chuyến luôn thuộc người dùng, quyền sở hữu kiểm ở server. |
| Q5 | Làm thêm: mùa đẹp, chợ phiên, nội dung văn hóa, lưu ý an toàn. Giá vé chỉ điền vào `ticketPrice` (chi phí đã có ở ADR-58). Tuyến khám phá của Công viên địa chất để sau. |
| Q6 | Lịch gồm: tiêu đề, tóm tắt, số ngày/đêm, phương tiện phù hợp, tháng nên đi, nguồn, ngày cập nhật, ẩn/hiện. Mỗi ngày có các điểm ghé theo thứ tự, **bắt buộc là Destination trong hệ thống**, thị trấn ngủ đêm thuộc `OVERNIGHT_TOWN_CENTERS`, và ghi chú của ngày cho những chặng ngoài hệ thống. |
| Q7 | Không lưu giờ cố định, chỉ lưu thứ tự và thời lượng gợi ý (mặc định lấy từ Destination). Giờ được tính khi sao chép. |
| Q8 | Sao chép **không cần AI**: chọn ngày đi, phương tiện, giờ bắt đầu → dựng bản đề xuất → `/api/trips/validate` → xem trước kèm lỗi và lưu ý → xác nhận → `saveTrip`. Muốn chỉnh tiếp thì dùng Trợ lý. Sau khi sao chép, người dùng tự lo xe và thời gian. Lúc lưu chuyến vẫn phải qua Validator. |
| Q9 | Thêm `Destination.bestMonths` (tháng 1–12, tùy chọn) bên cạnh `bestVisitTime`. Ngày đi ngoài các tháng đẹp thì chỉ hiện **lưu ý**. Thiếu dữ liệu thì không hiện gì, và không coi là "đạt". |
| Q10 | Chợ phiên là Destination có giờ mở theo thứ (seed 17: Chợ phiên Đồng Văn và Mèo Vạc họp Chủ nhật). Validator giờ mở cửa sẵn có tự báo khi xếp sai ngày. Chưa làm chợ theo lịch âm. |
| Q11 | Thêm cờ `Destination.isMountainPass`. Khi chặng tới hoặc qua điểm đèo được dự kiến sau hoàng hôn thì hiện **lưu ý** "không nên đổ đèo khi tối/sương mù". Thêm ghi chú tĩnh về CCCD khi lưu trú và giấy phép vùng biên cho khách nước ngoài. Chỉ là lưu ý, không chặn. |
| Q12 | Lễ hội, dân tộc, nghề thủ công, ẩm thực được nhập thành CultureContent/RAG **từ nguồn gốc** (Công viên địa chất, Báo Dân tộc và Miền núi…). Trang lịch hiện bài văn hóa liên quan qua `CultureDestination` của các điểm ghé. |
| Q13 | Chuyến được sao chép lưu `sourceReferenceItineraryId` cùng kết quả kiểm tra lúc tạo, để làm thống kê RQ2. |
| Q15 | Giữ nguyên Q6–Q13 (Q10 dùng giờ mở cửa). |
| Q16 | Mỗi lịch có tối đa 2 nhãn chủ đề: Săn mây, Nhẹ nhàng, Trải nghiệm văn hóa, Điểm nổi tiếng, Chụp ảnh, Mùa hoa. Danh sách lọc được theo nhãn, số ngày và phương tiện. |
| Q17/Q22 | **Nới giờ đúng cách:** mỗi ngày của chuyến có giờ bắt đầu và kết thúc riêng, cho phép 05:00–21:00, mặc định 08:00–18:00. Điểm ghé vẫn phải nằm trong giờ mở cửa. Lưu ý trước bình minh/sau hoàng hôn sẵn có vẫn chạy. Xem ADR-61. |
| Q18 | Nhịp độ (nhẹ/vừa/dày) là nhãn hiển thị và tiêu chí khi soạn, không phải luật mới của Validator. |
| Q19 | Lịch được nạp ẩn. Khi Admin bấm Xuất bản, hệ thống chạy Validator với **ngày mẫu và phương tiện** Admin chọn. Còn lỗi thì không xuất bản. Có lưu ý thì vẫn xuất bản được. |
| Q21 | Điểm đến mới trong đợt dữ liệu này để **hiển thị ngay**, theo quyết định của chủ dự án (2026-11-30), ngoại lệ với quy tắc "điểm mới bắt đầu ẩn" của product-spec. Dữ liệu phải lấy theo nguồn ngay từ đầu (`docs/analysis/19-destination-data-verification-2026-11-30.md`). |
| Q23 | Điểm săn mây là Destination thật, có giờ mở sớm và tọa độ có nguồn, Admin duyệt. |
| Q24 | Khoảng 10–12 lịch, dài 2–6 ngày, có cả tuyến vòng cung và vùng xa (Hoàng Su Phì, Chiêu Lầu Thi, Bắc Mê). Tây Côn Lĩnh chỉ để demo với giảng viên, không đưa vào lịch. |

## Ngoài phạm vi

- Người dùng tự chia sẻ chuyến thành lịch tham khảo (vì cộng tác/chia sẻ nằm ngoài MVP).
- AI tự sinh lịch tham khảo.
- Chợ phiên theo lịch âm, các tuyến khám phá của Công viên địa chất, đặt chỗ hay thanh toán.
- Biến lưu ý mùa, đèo hay biên giới thành luật chặn.

## Mô hình dữ liệu (đề xuất, cần migration Prisma)

- `ReferenceItinerary`: `id`, `slug`, `title`, `summary`, `durationDays`, `transports TripTransport[]`, `themes ReferenceTheme[]` (≤ 2), `pace` (RELAXED|MODERATE|PACKED), `bestMonths Int[]`, `sourceNote`, `reviewedAt`, `visibility` (mặc định HIDDEN), `publishedValidation Json?` (ngày mẫu, phương tiện, kết quả), `createdAt`, `updatedAt`, `deletedAt`.
- `ReferenceItineraryDay`: `dayIndex`, `overnightTown` (phải thuộc `OVERNIGHT_TOWN_CENTERS`, ngày cuối không có), `note`.
- `ReferenceItineraryStop`: `order`, `destinationId` (FK, bắt buộc), `plannedDurationMinutes?`.
- `Trip.sourceReferenceItineraryId?` cùng kết quả kiểm tra lúc tạo.
- `Destination.bestMonths Int[]`, `Destination.isMountainPass Boolean @default(false)`.
- Khung giờ theo ngày nằm trong JSON requirement/`dayRhythm` (giống ADR-60, không cần cột mới): `days[i].startMinute`, `days[i].endMinute`.

## Câu chuyện (story) đề xuất

1. **WIN-01: khung giờ theo ngày** (ADR-61): bỏ ép 08:00 ở `planner-engine.ts:174`. `PLANNING_WINDOW` trở thành mặc định. Giới hạn sớm nhất của Validator (06:00) hạ xuống theo giờ bắt đầu của ngày, sàn 05:00. Hỗ trợ cả form, trợ lý và màn chỉnh chuyến. Có test hồi quy.
2. **REF-01: Admin quản lý lịch tham khảo**: tạo, sửa, ẩn/hiện, cổng Xuất bản chạy Validator.
3. **REF-02: trang công khai** `/itineraries` và `/itineraries/[slug]`: lọc, chi tiết, bài văn hóa liên quan, ghi chú an toàn.
4. **REF-03: "Dùng làm chuyến của tôi"**: dựng bản đề xuất không cần AI, xem trước, `saveTrip`, lưu `sourceReferenceItineraryId`.
5. **ADV-01: lưu ý mùa** (`bestMonths`) và **ADV-02: lưu ý đổ đèo lúc tối** (`isMountainPass`) kèm ghi chú vùng biên.
6. **DATA-01: dữ liệu**: chuẩn hóa điểm đến theo file xác minh 19, thêm điểm săn mây, soạn 10–12 lịch, nhập nội dung văn hóa từ nguồn gốc.

Thứ tự: WIN-01 và DATA-01 làm trước (lịch săn mây cần cả hai). Sau đó REF-01 → REF-02 → REF-03. ADV-01/02 làm độc lập.

## Dữ liệu Dev (đã làm 2026-11-30)

- Chèn vào Dev 18 điểm đến công khai mà Dev còn thiếu, lấy từ prod (prod chỉ đọc, giữ nguyên id, chỉ chèn thêm): 18 destination, 126 ngày mở cửa, 126 khung giờ, 64 nguồn. Chưa chép ảnh, editorial và liên kết khu vực.
- Nạp bảng `destination_travel_time` cho 38 điểm qua `populate-destination-travel-time.mts`.

## ADR-61 (đề xuất): Khung giờ lập lịch theo từng ngày

- **Bối cảnh:** `PLANNING_WINDOW` 08:00–18:00 cố định, cộng với chỗ ép tại `planner-engine.ts:174`, làm `firstDayStartMinute` (ADR-60) không có tác dụng khi đặt trước 08:00. Do đó không lập được lịch ngắm bình minh hay săn mây.
- **Quyết định:** mỗi ngày có `startMinute`/`endMinute` trong khoảng 05:00–21:00, mặc định 08:00–18:00. `firstDayStartMinute` của ADR-60 thành giá trị của Ngày 1, giữ tương thích ngược. Bộ lập lịch, bộ sửa quá giờ và Validator dùng khung của từng ngày. Giờ mở cửa và các lưu ý mặt trời giữ nguyên.
- **Phương án bị loại:** ghi săn mây thành ghi chú ngoài lịch (chủ dự án từ chối vì là cách lách); nới khung cố định cho mọi chuyến (làm thay đổi lịch của người không cần).
- **Hệ quả:** chuyến đã lưu vẫn hợp lệ nhờ mặc định. Không cần migration vì giờ nằm trong JSON requirement. Cần test hồi quy cho ADR-55 và ADR-60.

## Vòng 2: giao diện chuyến đi gợi ý (2026-11-30)

Chủ dự án chốt sau khi xem trang `/itineraries` trên trình duyệt. Thay thế các phần giao diện của REF-02/REF-03 ở trên; dữ liệu, cổng xuất bản và luật kiểm tra giữ nguyên.

| # | Quyết định |
|---|---|
| R1 | Bỏ mục "Lịch tham khảo" khỏi header. Thêm tab thứ ba **"Chuyến đi gợi ý"** trong `/trips` (`?tab=suggested`). Guest xem được tab này (giữ Q4); tab "Hành trình của tôi" vẫn bắt đăng nhập. |
| R2 | Chi tiết ở `/trips/suggested/[slug]`. `/itineraries` và `/itineraries/[slug]` chuyển hướng vĩnh viễn sang địa chỉ mới. |
| R3 | Bộ lọc là một hàng 3 dropdown (Chủ đề, Số ngày, Phương tiện), mỗi cái chọn một giá trị, mặc định "Tất cả", có "Xóa lọc". |
| R4 | Trang chi tiết hai cột: timeline đầy đủ bên trái, khung "Dùng làm chuyến của tôi" cố định bên phải (xuống dưới trên điện thoại). Timeline dựng ngay khi mở theo ngày mẫu và phương tiện của `publishedValidation`, ghi "Giờ minh họa theo ngày mẫu dd/mm", và tính lại khi người dùng đổi ngày, phương tiện hoặc nơi xuất phát. Preview của ngày mẫu được cache ở server. |
| R5 | Bỏ "Giờ muốn về" (`returnDeadlineMinute`) khỏi toàn hệ thống. Xem ADR-62. |
| R6 | Ô chọn giờ là `TimeField` 24 giờ (Giờ : Phút, phút nhảy 5) trong `packages/ui`, dùng cho các form của người dùng. Màn Admin giờ mở cửa để sau. |
| R7 | Giao diện dùng tên **"Chuyến đi gợi ý"**; code giữ `ReferenceItinerary`. |
| R8 | Thẻ ngày dùng lại thành phần của chuyến AI: dòng tóm tắt lộ trình, từng điểm có giờ đến, thời gian tham quan, thời gian di chuyển, ảnh nhỏ, link điểm đến, lưu ý của Validator tại điểm; ghi chú ngày; thẻ nghỉ đêm. Không hiện thời tiết và chi phí. |
| R9 | Chưa chọn nơi xuất phát thì chỉ hiện các ngày của lịch. Khi có nơi xuất phát và ngày đi/về, timeline thêm thẻ ngày di chuyển, thẻ xuất phát và thẻ về. Bỏ danh sách xem trước ở cuối khung bên phải. |
| R10 | Thẻ danh sách dùng khung của "Hành trình của tôi": ảnh bìa từ điểm đầu tiên có ảnh, tiêu đề, tối đa 2 nhãn, "N ngày · M điểm · nhịp · phương tiện", nơi nghỉ đêm, tóm tắt cắt 2 dòng. |

Story: [UI-TIME-01](../stories/UI-TIME-01.md) → [JOURNEY-62](../stories/JOURNEY-62.md) → [REF-04](../stories/REF-04.md). Cả ba đã làm (2026-11-30, chưa commit).

## Vòng 3: đầy đủ như chuyến AI và dàn đều ngày (2026-11-30)

Chủ dự án chốt sau khi xem trang chi tiết đã thiết kế lại. Số liệu đo trên Dev: phần lớn các ngày của 12 lịch kết thúc trong khoảng 10:00–13:00 (Du Già ngày 3, Hoàng Su Phì ngày 2–3, Chiêu Lầu Thi chỉ 1 điểm/ngày).

| # | Quyết định |
|---|---|
| S1 | Font chung của site là Be Vietnam Pro; chữ menu header đạt tương phản 4,5:1; link nhảy tới mục không bị header che. Bỏ dải lộ trình ở trang chi tiết. |
| S2 | Dàn đều ngày bằng cách **sửa dữ liệu lịch**, không để máy chủ tự lấp chỗ trống (giữ Q7/Q8). Ngày ngắn có chủ ý (săn mây, chợ phiên, nghỉ ngơi) ghi lý do trong ghi chú ngày. |
| S3 | Được thêm điểm đến mới có nguồn ở vùng còn thiếu (như đợt dữ liệu 19/20, hiện ngay theo Q21); lịch vẫn không đủ điểm thì rút ngắn số ngày. |
| S4 | Không có ngưỡng giờ kết thúc. Màn Kiểm tra/Xuất bản của Admin hiện bảng tóm tắt từng ngày theo ngày mẫu: số điểm, giờ bắt đầu, giờ kết thúc, thời gian trống trước 17:00. |
| S5 | Trang chi tiết có **chi phí ước tính**: nhập số người 1–99 (cả khách xem; trần chỉ chặn lỗi gõ), hiện trung bình mỗi người và tổng nhóm, tính có chia xe/phòng như chuyến AI; mức mặc định ăn phổ thông, ngủ homestay, ghi rõ trong khối, không có ô chọn mức. |
| S9 | Hàm chi phí dùng chung nâng giới hạn số người từ 20 lên 99. Ô tô tính 1 xe 16 chỗ cho mỗi 14 người cho **cả tiền xăng và tiền thuê** (trước đây xăng luôn tính 1 xe); xe máy 2 người một xe, phòng 2 người một phòng. Chuyến AI đổi theo. |
| S6 | **Gợi ý ăn trưa/tối và địa điểm nên ghé** lấy từ Google Places một lần cho mỗi phiên bản lịch, giữ 7 ngày, hiện bằng thẻ gợi ý của chuyến AI với nhãn "gợi ý, chưa kiểm tra". |
| S7 | **Lưu ý** mùa, đèo khi tối, mặt trời luôn hiện; **thời tiết** chỉ hiện khi người dùng chọn ngày đi thật trong khoảng có dự báo. |
| S8 | "Lưu thành chuyến" mang theo bảng chi phí (theo ngày đi, số người, nơi xuất phát thật) dưới dạng mục đã ghim và các gợi ý ăn uống, địa điểm nên ghé. Chỗ nghỉ người dùng tự chọn sau. |

Story: [UI-SITE-01](../stories/UI-SITE-01.md) → [DATA-02](../stories/DATA-02.md) → [REF-05](../stories/REF-05.md) → [REF-06](../stories/REF-06.md). Cả bốn đã làm (2026-11-30, chưa commit); việc còn mở ghi trong từng story.

## Vòng 4: hệ thống tự xếp giờ đi và về (2026-11-30)

Chủ dự án chốt khi xem khung "Dùng làm chuyến của tôi": người dùng không phải nhập giờ, ứng dụng tự xếp. Xem [ADR-63](../decisions.md).

| # | Quyết định |
|---|---|
| T1 | Người dùng chỉ nhập ngày đi, nơi xuất phát, **cách lên Hà Giang** (xe khách tới TP Hà Giang, hoặc tự đi xe từ nhà) và xe đi trong Hà Giang. Bỏ ô giờ khởi hành, giờ bắt đầu về, "Bắt đầu tham quan ngày 1" và hai ô tích ngày đi/ngày về. |
| T2 | Xe khách: hệ thống chọn chuyến đêm để sáng sớm Ngày 1 tới TP Hà Giang, và chuyến về sau khi lái về tới TP Hà Giang ngày cuối. Không kịp chuyến tối thì tự đặt chuyến sáng hôm sau và ghi trên lịch. Giờ xe là giờ dự kiến. |
| T3 | Tự đi xe: hệ thống tự tính giờ khởi hành và có cần ngày đi/ngày về hay không, theo quãng đường. Không lái qua nửa đêm; đi trước bình minh có lưu ý. |
| T4 | Giờ do hệ thống xếp hiện trên bản xem trước; bấm Lưu là chấp nhận; sửa được sau khi lưu. |
| T5 | Chi phí: xe khách cộng vé hai chiều; tự đi tính xăng. Không tính thuê xe. |
| T6 | Làm theo thứ tự: trang chuyến đi gợi ý, rồi trợ lý (thôi hỏi giờ khởi hành), rồi modal sửa chuyến. |

Spec chi tiết: [system-scheduled-journey-spec.md](system-scheduled-journey-spec.md). Story: [JOURNEY-63A](../stories/JOURNEY-63A.md) → [JOURNEY-63B](../stories/JOURNEY-63B.md) → [JOURNEY-63C](../stories/JOURNEY-63C.md).
