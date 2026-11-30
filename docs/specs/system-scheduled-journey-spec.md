# Spec: Hệ thống tự xếp giờ đi và về (ADR-63)

Trạng thái: **đã chốt, chưa làm** (2026-11-30, nhánh `feat/reference-itineraries`). Nguồn quyết định: buổi hỏi đáp với chủ dự án ngày 2026-11-30, khi chủ dự án xem khung "Dùng làm chuyến của tôi". Tóm tắt quyết định: [reference-itineraries-spec.md](reference-itineraries-spec.md) §Vòng 4 (T1–T6), [ADR-63](../decisions.md).
Thuật ngữ: "Cách lên Hà Giang", "Giờ do hệ thống xếp" trong [GLOSSARY.md](../../GLOSSARY.md); cùng với Trip hub (điểm tập kết), Access leg (chặng tiếp cận), Travel day (ngày đi / ngày về).
Story: [JOURNEY-63A](../stories/JOURNEY-63A.md) (gồm T7, T9) → [DATA-03](../stories/DATA-03.md) (T8) → [JOURNEY-63B](../stories/JOURNEY-63B.md) → [JOURNEY-63C](../stories/JOURNEY-63C.md).

## Vấn đề

- Mọi form có nơi xuất phát đều bắt người dùng nhập giờ:
  - giờ khởi hành ngày đầu (`journey.departureMinute`);
  - giờ bắt đầu về khi có ngày về riêng (`journey.returnDepartureMinute`);
  - riêng trang chuyến đi gợi ý còn có ô "Bắt đầu tham quan ngày 1" và hai ô tích "Thêm 1 ngày đi lên / về".
- Hai giờ đầu là bắt buộc qua `missingJourneyFields()` (`modules/trip-origin/trip-origin-contract.ts`). Trợ lý AI cũng hỏi giờ khởi hành (`recordTripInfo.departureMinute`).
- Chủ dự án: người dùng đã cho biết ngày đi, số ngày và nơi xuất phát thì ứng dụng phải tự xếp giờ đi, giờ về và ngày đi/ngày về sao cho hợp lý. Nếu người dùng phải tự biết giờ khởi hành thì ứng dụng không còn tác dụng.
- Thực tế:
  - Phần lớn người đi từ Hà Nội đi **xe khách** (thường là xe đêm) lên TP Hà Giang rồi đi xe máy ở đó.
  - Một số người **tự đi xe** từ nhà, có khi khởi hành rất sớm.

## Quyết định đã chốt

| # | Quyết định |
|---|---|
| T1 | Người dùng chỉ nhập: ngày đi, nơi xuất phát, **cách lên Hà Giang** (xe khách tới TP Hà Giang, hoặc tự đi xe từ nhà) và xe đi trong Hà Giang (xe máy / ô tô). Bỏ: ô giờ khởi hành, ô giờ bắt đầu về, ô "Bắt đầu tham quan ngày 1", hai ô tích ngày đi/ngày về. |
| T2 | **Xe khách:** hệ thống chọn chuyến đêm để sáng sớm Ngày 1 tới TP Hà Giang. Ngày cuối, hệ thống tính giờ lái về tới TP Hà Giang rồi chọn chuyến về sau giờ đó. Không kịp chuyến tối thì tự đặt chuyến sáng hôm sau và ghi rõ trên lịch. Người dùng không phải chọn gì. |
| T3 | **Tự đi xe:** hệ thống tự tính giờ khởi hành và tự quyết có cần ngày đi / ngày về hay không, theo quãng đường. Không bao giờ xếp lái xe qua nửa đêm. Đi trước bình minh thì kèm lưu ý (đã có). |
| T4 | Giờ do hệ thống xếp hiện trên bản xem trước. Bấm "Lưu" là chấp nhận. Validator kiểm tra phần tự lái như mọi chuyến. Muốn khác thì sửa sau khi lưu. |
| T5 | Chi phí: xe khách thì cộng **vé xe khách hai chiều × số người**; tự đi xe thì tính xăng như hiện nay. **Không tính thuê xe** trong cả hai cách. |
| T6 | Làm theo thứ tự: trang chuyến đi gợi ý (63A), trợ lý AI (63B), modal sửa nơi xuất phát của chuyến đã lưu (63C). |
| T7 | **Lịch theo ngày mẫu** trên trang chi tiết (khách chưa nhập gì) hiện sẵn theo cách đi mặc định: **xe khách từ Hà Nội**, gồm chuyến đêm, chặng lái về TP Hà Giang ngày cuối và giờ xe về. Ghi rõ đây là giả định ("Minh họa: đi xe khách từ Hà Nội"). Chi phí ước tính ở trang dùng cùng giả định này. |
| T8 | **Rà dữ liệu 12 lịch mẫu** với xe khách từ Hà Nội trên ngày mẫu. Sửa ghi chú ngày cuối cho đúng: kịp chuyến tối hay phải đi chuyến sáng hôm sau. Bỏ các câu không còn đúng như "Ngày cuối kết thúc sớm để còn chặng về" khi chặng về đã hiện trên lịch. Chạy lại `seed-reference-itineraries.mts --publish` trên Dev. |
| T9 | **Màn Kiểm tra/Xuất bản của Admin:** bảng tóm tắt từng ngày (DATA-02) thêm dòng "Chuyến về (xe khách từ Hà Nội): tối HH:MM / sáng hôm sau". Chỉ để tham khảo, không chặn xuất bản, không có ngưỡng. |

## Ngoài phạm vi

- Lịch giờ thật của nhà xe, đặt vé, thanh toán.
- Tàu hỏa, máy bay, các điểm tập kết khác ngoài TP Hà Giang.
- Lái xe ban đêm qua nửa đêm (vẫn là vi phạm của Validator).
- Tính tiền thuê xe máy hoặc ô tô.
- Đổi cách chọn điểm hay số ngày của lịch tham khảo.

## Hành vi

### Đầu vào của người dùng

| Ô | Bắt buộc | Ghi chú |
|---|---|---|
| Ngày đi | Có | Ngày người dùng muốn bắt đầu tham quan (Ngày 1). |
| Nơi xuất phát | Có | Như hiện nay: tìm và xác nhận địa điểm. |
| Cách lên Hà Giang | Có | Mặc định "Xe khách". |
| Xe đi trong Hà Giang | Có | Xe máy / ô tô, trong số phương tiện của lịch. |

### Xe khách (T2)

- Phần được kiểm tra bắt đầu ở **điểm tập kết TP Hà Giang** (`TRIP_HUBS` `HA_GIANG_CITY`, bến xe phía Nam), giống cách trợ lý đang làm. Đoạn từ nơi xuất phát tới TP Hà Giang là **chặng tiếp cận**: chỉ ước tính, không là đầu vào của Validator.
- **Chiều đi:** chuyến đêm, khởi hành tối hôm trước Ngày 1, tới TP Hà Giang sáng sớm Ngày 1. Sau đó là bước chuẩn bị tại điểm đến (nghỉ, nhận xe), rồi tham quan theo giờ bắt đầu của Ngày 1. Đêm trên xe không tính là đêm lưu trú.
- **Chiều về:** ngày cuối có thêm chặng lái (có kiểm tra) từ điểm cuối về TP Hà Giang. Hệ thống chọn chuyến về sớm nhất mà vẫn kịp (có khoảng đệm). Không kịp chuyến muộn nhất trong tối thì đặt chuyến sáng hôm sau, thêm một đêm ở TP Hà Giang và ghi rõ trên lịch.
- Mọi giờ xe hiện là **"giờ xe dự kiến, kiểm tra với nhà xe"**.

### Tự đi xe (T3)

- Hệ thống định tuyến từ nơi xuất phát tới điểm đầu Ngày 1, rồi chọn một trong hai:
  - **Gần:** khởi hành sáng Ngày 1, giờ tính lùi từ giờ bắt đầu tham quan.
  - **Xa:** thêm một ngày đi trước lịch, khởi hành sáng sớm, ngày đó chỉ di chuyển và nghỉ đêm. Thời gian còn lại là thời gian tự do, đúng định nghĩa Travel day.
- Chiều về:
  - Về trong ngày cuối nếu tới nhà trước nửa đêm.
  - Nếu không: thêm một ngày về, khởi hành buổi sáng.
- Không có chặng tự lái nào qua nửa đêm. Khởi hành trước bình minh dùng lưu ý sẵn có (`buildPreSunriseDepartureWarnings`, lưu ý đổ đèo khi tối).

### Hiển thị và lưu (T4)

- Bản xem trước hiện các mốc: giờ lên xe / giờ khởi hành, giờ tới, giờ xe về hoặc giờ về tới nhà. Mỗi mốc ghi là giờ do hệ thống xếp.
- "Lưu thành chuyến" gửi đi không có giờ nào. Server tự xếp lại giờ theo cùng quy tắc, chạy Validator như hiện nay, rồi lưu giờ đã xếp vào chuyến (`journeySnapshot`).
- Giữ hợp đồng SUCCESS/FAILED/UNKNOWN và khóa idempotency. Khóa gắn với body người dùng gửi (như REF-06), nên gửi lại cùng body không tạo thêm chuyến dù kết quả định tuyến hơi khác.
- Chuyến đã lưu và cuộc trò chuyện cũ có giờ do người dùng nhập vẫn đọc và hiển thị được.

### Chi phí (T5)

- **Xe khách:** thêm dòng "Vé xe khách (đi và về)" = vé một chiều × 2 × số người. Giá lấy từ `PRICE_REFERENCE_BUS_ROUTES` (hiện chỉ có Hà Nội ⇄ TP Hà Giang, 325.000đ/lượt, giá giữa của bảng tham khảo). Xăng chỉ tính phần lái trong Hà Giang, kể cả chặng lái về TP Hà Giang.
- **Tự đi xe:** xăng theo toàn bộ quãng đường đã định tuyến, như hiện nay.
- Không có dòng thuê xe. Bản ghim chi phí khi lưu (REF-06) dùng đúng cách đi đã chọn.

## Giá trị mặc định khi làm

Đây là chi tiết triển khai do nhóm đặt, không phải lựa chọn của người dùng. Đặt thành hằng số có tên, ghi lại trong story khi làm:

- Xe đêm chiều đi: khởi hành khoảng 21:00, tới TP Hà Giang khoảng 04:30. Ngày 1 tham quan từ giờ bắt đầu của lịch (mặc định 08:00).
- Chuyến về buổi tối: chọn trong khoảng 19:00–22:00; khoảng đệm trước giờ xe là 60 phút. Chuyến sáng hôm sau: khoảng 07:00.
- Tự đi xe:
  - Ngưỡng "xa" là khoảng 4 giờ lái kể cả nghỉ dọc đường.
  - Ngày đi khởi hành 06:00.
  - Ngày về (khi cần) khởi hành 07:00.

### Lịch mẫu, ngày mẫu và cổng Admin (T7–T9)

- **Lịch theo ngày mẫu (T7):**
  - Trước đây trang chi tiết chỉ hiện các ngày tham quan theo ngày mẫu. Nay hiện thêm chặng đi và về theo giả định "xe khách từ Hà Nội", cùng quy tắc ở trên. Phần này vẫn được cache ở server như hiện nay.
  - Khi người dùng chọn nơi xuất phát hoặc cách đi khác, lịch tính lại theo lựa chọn của họ.
  - Tiêu đề ghi rõ: "Giờ minh họa theo ngày mẫu dd/mm, đi xe khách từ Hà Nội".
- **Dữ liệu 12 lịch mẫu (T8):** việc dữ liệu, làm sau 63A vì cần quy tắc xếp giờ mới.
  - Ghi cho từng lịch: giờ về tới TP Hà Giang, chuyến về tối hay sáng hôm sau.
  - Sửa ghi chú ngày cuối cho khớp. Không đổi điểm ghé chỉ để kịp xe; nếu muốn đổi thì hỏi chủ dự án.
  - Ghi kết quả vào tài liệu phân tích dữ liệu như đợt 22.
- **Cổng Admin (T9):**
  - Kiểm tra/Xuất bản chạy thêm giả định xe khách từ Hà Nội trên ngày mẫu và hiện dòng "Chuyến về" trong bảng tóm tắt từng ngày.
  - `publishedValidation.daySummary` ghi thêm thông tin này.
  - Không chặn, không ngưỡng, như S4.

## Chỗ cần sửa trong code

- `modules/trip-origin/trip-origin-contract.ts`: `missingJourneyFields()` không còn đòi giờ ở các luồng tự xếp. Thêm cách lên Hà Giang vào hợp đồng hành trình (dữ liệu nằm trong JSON requirement/journey, không cần migration).
- `modules/trip-origin/journey-planner.ts`: nhận giờ khởi hành do hệ thống tính thay vì `journey.departureMinute` bắt buộc; tự quyết ngày đi/ngày về (hiện nay phụ thuộc `departureMinute`).
- `modules/reference-itinerary/reference-itinerary-plan.ts`: bỏ `travelDayBefore`, `travelDayAfter`, `firstDayStartMinute` khỏi đầu vào người dùng; hệ thống tự quyết. Cập nhật `referenceCopyInputSchema`.
- `app/trips/suggested/[slug]/suggested-workspace.tsx`, `components/trip-origin/trip-journey-editor.tsx`: bỏ các ô giờ và ô tích, thêm "Cách lên Hà Giang".
- `modules/reference-itinerary/reference-itinerary-cost.ts`, `reference-itinerary-extras.ts`: dòng vé xe khách, quãng đường tính xăng theo cách đi.
- T7: `modules/reference-itinerary/reference-itinerary-service.ts` (`getReferenceSampleTimeline`, `sampleOptionsOf`): lịch mẫu chạy kèm giả định xe khách từ Hà Nội; `app/trips/suggested/[slug]/page.tsx`, `suggested-workspace.tsx`: tiêu đề và chi phí theo giả định này.
- T8: `scripts/seed-reference-itineraries.mts` (ghi chú ngày cuối; `--show` in thêm chuyến về), tài liệu `docs/analysis/`.
- T9: `reference-itinerary-plan.ts` (`daySummaries`), `app/admin/reference-itineraries/reference-editor.tsx` (dòng "Chuyến về").
- 63B: `modules/tripsage-chat/tripsage-chat-tools.ts` (`recordTripInfo.departureMinute`, `MissingTripInfo`), prompt và câu hỏi còn thiếu.
- 63C: `components/trip-origin/trip-journey-edit-modal.tsx`.

## Tiêu chí chấp nhận

- Khung "Dùng làm chuyến của tôi" không còn ô nhập giờ hay ô tích ngày đi/về. Chọn ngày đi, nơi xuất phát và cách lên Hà Giang là thấy lịch đầy đủ, có giờ.
- Hà Nội + xe khách + lịch "Cung đường Hạnh Phúc 3 ngày": tối hôm trước có chuyến đêm, Ngày 1 tham quan từ sáng, ngày cuối có chặng về TP Hà Giang và chuyến về (tối hoặc sáng hôm sau, ghi rõ).
- Hà Nội + tự đi xe máy: có ngày đi khởi hành sáng sớm, không có chặng lái qua nửa đêm, có lưu ý nếu đi trước bình minh.
- Lưu chuyến qua Validator. Gửi lại cùng khóa và cùng body không tạo chuyến thứ hai. Chuyến cũ có giờ người dùng nhập vẫn mở được.
- Chi phí: xe khách có dòng vé hai chiều đúng số người, không có dòng thuê xe. Nơi xuất phát chưa có giá vé thì bảng ghi "chưa tính" theo cách hiện có.
- Trang chi tiết (khách, chưa nhập gì): lịch theo ngày mẫu có chuyến đêm từ Hà Nội, chặng về TP Hà Giang và giờ xe về, ghi rõ là giả định; chi phí có dòng vé xe khách.
- 12 lịch mẫu đã rà với xe khách từ Hà Nội; ghi chú ngày cuối khớp với lịch hiển thị; kết quả có trong tài liệu phân tích; vẫn qua cổng kiểm tra và đã xuất bản lại trên Dev.
- Màn Admin hiện dòng "Chuyến về" trong bảng tóm tắt sau khi Kiểm tra; không chặn xuất bản.
- Có test cho cả hai cách đi và cho trường hợp không kịp chuyến tối. Typecheck, test liên quan, `git diff --check` đạt.

## Việc còn mở

- Nơi xuất phát ngoài Hà Nội đi xe khách: chưa có giá vé tham khảo. Bảng chi phí sẽ ghi "chưa tính"; cần bổ sung bảng giá nếu muốn tính.
- Giờ xe là giả định. Nên có nguồn lịch nhà xe trước khi đưa lên production.
