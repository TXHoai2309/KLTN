# Dữ liệu thời gian tham quan của điểm đến — cấu trúc và cách đọc để lập hành trình

Tài liệu cho AI (hoặc người) viết phần lập hành trình đọc dữ liệu giờ giấc của điểm đến. Quyết định gốc: ADR-71 trong `docs/decisions.md`.

- **Đã có:** bảng, form admin, dữ liệu dev điền theo docx `chi tiết điểm đến hà giang`.
- **Chưa có:** code planner, optimizer, validator hay chat nào đọc `timeWindows` / `scheduleRules`. Mục 5–6 là **quy tắc diễn giải đề xuất**. Các trọng số là điểm khởi đầu, cần chủ dự án chốt.

## 0. Form admin "Thông tin lập hành trình" → trường dữ liệu

Trang `/admin/destinations/{id}/edit`, mục **Thông tin lập hành trình**. Mô tả của mục trên form: "Bỏ trống không có nghĩa là 0 phút hoặc luôn mở cửa", tức là ô trống = **chưa có dữ liệu**. Các ô theo thứ tự trên form:

| # | Ô trên form | Trường dữ liệu | Nhập gì / form chặn gì | AI lập lịch dùng thế nào |
|---|---|---|---|---|
| 1 | Thời lượng tham quan gợi ý (phút) | `suggestedDurationMinutes` | Số nguyên 1–10080, hoặc bỏ trống | Thời lượng mặc định khi xếp |
| 2 | Thời lượng tối thiểu (phút) | `minimumDurationMinutes` | Như trên | **Cứng**: không xếp ngắn hơn; trống = thiếu dữ liệu |
| 3 | Giờ hoạt động | `openingDays[7]` | Mỗi thứ chọn **Mở cửa** (≥ 1 khoảng giờ, không chồng lấn, không qua đêm) / **Đóng cả ngày** / **Chưa có dữ liệu**. Có nút "Sao chép lịch từ" ngày khác. | **Cứng**: chỉ xếp trong khoảng mở; "Chưa có dữ liệu" ≠ mở |
| 4 | Lịch đặc biệt (chu kỳ, âm lịch, dương lịch) | `scheduleRules[]` (≤ 10) | Mỗi dòng gồm: **Tên dịp**; **Kiểu lịch** (Chu kỳ N ngày / Âm lịch hằng năm / Dương lịch hằng năm); **Tác dụng** (Chỉ hoạt động những ngày này / Dịp nên ghé). Chu kỳ cần **Chu kỳ (ngày)** 2–60 và **Một ngày họp đã biết chắc**. Hằng năm cần **Chọn tháng**, **Ngày âm/dương lịch**, **Kéo dài (ngày)** 1–30. **Giờ bắt đầu/kết thúc** không bắt buộc: điền cả hai hoặc bỏ trống cả hai. **Ghi chú** ≤ 500 ký tự. | "Chỉ hoạt động" = **cứng** (chỉ ghé được những ngày đó). "Dịp nên ghé" = **mềm** (cộng điểm ngày đó). Chợ họp cố định một thứ trong tuần thì nhập ở ô 3, không nhập ở đây. |
| 5 | Khung giờ trong ngày | `timeWindows[]` (≤ 12) | Mỗi dòng gồm: **Loại** (Đẹp / Nên tránh); **Từ**; **Đến** (có ô "Đến hết ngày" = 24:00); **Lý do chọn / tránh giờ này** (bắt buộc, ≤ 300 ký tự); **Tháng áp dụng** (bỏ trống = cả năm). Các khung dùng chung tháng không được chồng nhau. | **Mềm**: cộng điểm khi lượt ghé trùng khung Đẹp, trừ điểm khi trùng khung Nên tránh. Lý do dùng để giải thích cho người dùng. |
| 6 | Tháng đẹp nhất (T1–T12) | `bestMonths[]` | Chọn nhiều, "chỉ chọn khi có nguồn" | **Mềm**: cộng điểm khi đi đúng tháng; trống = chưa biết |
| 7 | Điểm ngoài trời | `isOutdoor` | Bật / tắt | Cảnh báo khi xếp sau hoàng hôn; xét thời tiết |
| 8 | Đường đèo / đoạn đường nguy hiểm | `isMountainPass` | Bật / tắt | Không đổ đèo khi trời tối hoặc sương mù |
| 9 | Thời điểm nên ghé (mô tả bằng lời) | `bestVisitTime` | Văn bản ≤ 2000 ký tự | Để diễn đạt cho người dùng. Planner hiện tại còn đọc khoảng giờ đầu tiên trong ô này (mục 9). |
| 10 | Ghi chú tham quan | `visitNotes` | Văn bản ≤ 4000 ký tự | Lưu ý an toàn, đặt trước, giấy phép, phần nào là ước lượng |

Giá vé (`ticketPrice`, `ticketVerification`) **không** nằm trong mục này.

Khi lưu, form gửi **cả danh sách** khung giờ và lịch đặc biệt; server thay toàn bộ danh sách cũ. Lỗi được báo đúng ô, ví dụ ô `timeWindows.0.end`.

**Form KHÔNG chặn các lỗi liên quan nhiều ô với nhau. AI lập lịch phải tự kiểm hoặc bỏ qua an toàn:**

- tối thiểu > gợi ý;
- khung **Đẹp** nằm ngoài giờ hoạt động;
- có lịch "Chỉ hoạt động những ngày này" mà giờ hằng tuần vẫn có ngày mở;
- thời lượng tối thiểu dài hơn khoảng mở dài nhất.

Dữ liệu dev hiện không vi phạm điều nào (kiểm 03/12/2026), nhưng admin có thể nhập sai về sau.

## 1. Quy ước chung

| Quy ước | Giá trị |
|---|---|
| Múi giờ | Giờ Việt Nam `Asia/Ho_Chi_Minh` (UTC+7, không có giờ mùa hè). Mọi giờ là giờ địa phương. |
| Giờ trong DB | Số phút tính từ 00:00 (`0`–`1440`). `1440` = hết ngày ("24:00"). |
| Giờ trong DTO / API | Chuỗi `"HH:mm"`; giờ kết thúc được phép `"24:00"`. |
| Khoảng giờ | Nửa mở `[start, end)`, luôn `start < end`. **Không có khoảng qua đêm**. Muốn qua đêm phải tách thành hai khoảng ở hai ngày. |
| Tháng | Số nguyên `1`–`12`, đã sắp xếp, không trùng. |
| Thứ | `MONDAY` … `SUNDAY`, luôn đủ 7 ngày theo thứ tự đó. |

**Hai kiểu "mảng tháng rỗng" mang nghĩa khác nhau. Không được nhầm:**

- `timeWindows[].months = []` nghĩa là **áp dụng cả năm**.
- `destination.bestMonths = []` nghĩa là **chưa biết** tháng đẹp. Không có nghĩa là tháng nào cũng đẹp.

## 2. Đọc dữ liệu ở đâu

- **Prisma:** `destination` có quan hệ `openingDays { intervals }`, `timeWindows`, `scheduleRules`. Hai quan hệ sau luôn lấy `orderBy: { position: "asc" }`.
- **DTO:** `toDestinationDto` trong `apps/web/src/modules/destination/destination-service.ts`. `destinationSelect` đã include đủ ba quan hệ.
- **Kiểu và hàm chuyển đổi:** `apps/web/src/modules/destination/destination-visit-timing.ts`. File này client-safe, không có I/O. Các export chính:
  - `TimeWindow`, `ScheduleRule`;
  - `timeWindowFromRow`, `scheduleRuleFromRow` (từ dòng DB sang DTO);
  - `timingToMinute`, `timingFromMinute`.
- **Đường ghi duy nhất:** form admin, qua `destination-v3-service.ts`. Mỗi lần lưu thay **cả danh sách** khung giờ và lịch, rồi tăng `contentRevision`.

## 3. Các trường và ý nghĩa

### 3.1 Thời lượng (trên `destination`)

| Trường | Kiểu | Ý nghĩa | Cách dùng |
|---|---|---|---|
| `minimumDurationMinutes` | `int?` (1–10080) | Ngắn nhất mà vẫn đáng ghé | **Cứng**. Không xếp ngắn hơn. `null` = thiếu dữ liệu, không được tự đặt. |
| `suggestedDurationMinutes` | `int?` | Thời lượng nên dành | Mặc định khi xếp. Có thể co về mức tối thiểu khi lịch chật. |

Ràng buộc: `minimum ≤ suggested`.

### 3.2 Giờ mở cửa hằng tuần (`openingDays[7]`)

```ts
openingDays: Array<{
  dayOfWeek: "MONDAY" | ... | "SUNDAY";
  status: "OPEN" | "CLOSED" | "UNKNOWN";
  intervals: Array<{ opensAt: "HH:mm"; closesAt: "HH:mm" | "24:00" }>; // chỉ có khi OPEN; không chồng lấn; đã sắp xếp
}>
```

- `OPEN`: có ít nhất một khoảng. Một ngày có thể có nhiều khoảng, ví dụ nghỉ trưa.
- `CLOSED`: đóng cả ngày.
- `UNKNOWN`: **chưa có dữ liệu. Không được coi là mở.** Planner phải báo thiếu dữ liệu, không âm thầm xếp vào.
- 24/7 được ghi là `OPEN 00:00–24:00` cho cả 7 ngày. Dùng cho đèo, bản làng, thắng cảnh mở.
- Chợ phiên họp **theo thứ cố định** (Chủ nhật) được ghi ở đây: Chủ nhật `OPEN`, các ngày khác `CLOSED`. Chợ phiên **không** ghi bằng lịch đặc biệt.

### 3.3 Lịch đặc biệt (`scheduleRules[]`, tối đa 10)

Dùng cho những lịch mà thứ trong tuần không diễn tả được.

```ts
type ScheduleRule = {
  kind: "EVERY_N_DAYS" | "LUNAR_YEARLY" | "SOLAR_YEARLY";
  effect: "ONLY_OPEN" | "HIGHLIGHT";
  label: string;              // tên dịp, ví dụ "Chợ phiên Phố Cáo"
  intervalDays: number|null;  // EVERY_N_DAYS: 2–60
  anchorDate: string|null;    // EVERY_N_DAYS: "YYYY-MM-DD", một ngày họp đã biết chắc
  month: number|null;         // YEARLY: 1–12 (âm lịch hoặc dương lịch tùy kind)
  day: number|null;           // YEARLY: ngày bắt đầu (âm ≤ 30; dương ≤ số ngày của tháng, cho phép 29/2)
  durationDays: number;       // số ngày liên tiếp kể từ ngày bắt đầu (EVERY_N_DAYS luôn = 1)
  start: "HH:mm"|null;        // khung giờ của dịp, hoặc null cả hai = cả ngày
  end: "HH:mm"|"24:00"|null;
  note: string|null;          // giải thích, nguồn, cảnh báo cho người dùng
};
```

Trường của kiểu không chọn luôn là `null`. Ví dụ `EVERY_N_DAYS` thì `month` và `day` đều `null`.

**`effect`**

- `ONLY_OPEN`: điểm **chỉ hoạt động** vào các ngày của lịch. Khi đó giờ hằng tuần được nhập là `CLOSED` cả 7 ngày.
  - Có `start`/`end`: đó là giờ mở trong ngày diễn ra.
  - Không có `start`/`end`: coi là mở cả ngày `00:00–24:00`.
- `HIGHLIGHT`: ngày có dịp là ngày **nên ghé**. Đây là điểm cộng mềm, không thay đổi giờ mở. `start`/`end` (nếu có) là lúc dịp sôi động nhất.

### 3.4 Khung giờ trong ngày (`timeWindows[]`, tối đa 12)

```ts
type TimeWindow = {
  kind: "BEST" | "AVOID";
  start: "HH:mm";
  end: "HH:mm" | "24:00";
  months: number[];   // [] = cả năm; [12, 1, 2] = chỉ các tháng đó
  reason: string;     // BẮT BUỘC, 1–300 ký tự: vì sao giờ này đẹp / nên tránh
};
```

- `BEST`: giờ đẹp để có mặt tại điểm. Dữ liệu dev bảo đảm mỗi khung `BEST` nằm trọn trong một khoảng mở của ít nhất một ngày.
- `AVOID`: giờ nên tránh, như tối và sương trên đèo, hoặc nắng gắt giữa trưa. Chỉ được ghi khi nguồn nói rõ nhược điểm kèm giờ.
- Các khung dùng chung tháng thì không chồng lấn nhau. Mảng đã sắp xếp theo `start`.
- `reason` là câu để **giải thích cho người dùng** vì sao xếp vào giờ đó. Chỉ dùng lại câu này, không tự bịa lý do khác.
- Một số `reason` có ghi "(ước lượng)". Đó là giờ suy ra, không lấy từ docx (Núi Cấm). Khi nói với người dùng nên giữ sắc thái "khoảng".

### 3.5 Các trường mềm khác

| Trường | Kiểu | Cách dùng |
|---|---|---|
| `bestMonths` | `int[]` | Cộng điểm khi tháng chuyến đi nằm trong danh sách. `[]` = chưa biết, không trừ điểm. |
| `isOutdoor` | `bool` | Xét thời tiết: mưa và sương ảnh hưởng mạnh. |
| `isMountainPass` | `bool` | Đèo hoặc đường nguy hiểm: không xếp lái qua sau hoàng hôn. Planner hiện đã có cảnh báo này. |
| `bestVisitTime` | `string?` | Văn bản cho người đọc: tóm tắt các buổi đẹp kèm lý do. Dùng để diễn đạt, **không dùng để tính giờ** khi đã có `timeWindows`. |
| `visitNotes` | `string?` | Lưu ý: đặt trước, an toàn, giấy phép, trang phục, phần nào là ước lượng. |
| `ticketPrice` + `ticketVerification` | `string?` + `UNKNOWN \| VERIFIED \| DISPUTED` | Chỉ nói "đã xác minh" khi `VERIFIED`. Giá từ docx được ghi "(tham khảo)". |

## 4. Bất biến dữ liệu (đã kiểm tra trên DB dev; mục 2–4 dưới đây form không tự chặn, xem mục 0)

1. Mỗi điểm có đủ 7 `openingDays`. Ngày `OPEN` có ít nhất 1 khoảng; ngày khác không có khoảng nào.
2. `minimumDurationMinutes ≤ suggestedDurationMinutes`. Thời lượng tối thiểu không dài hơn khoảng mở dài nhất, trừ điểm chỉ mở theo lịch `ONLY_OPEN`.
3. Mỗi khung `BEST` nằm trọn trong giờ mở của ít nhất một ngày.
4. Có lịch `ONLY_OPEN` thì cả 7 ngày đều là `CLOSED`.
5. Mỗi khung giờ đều có `reason`.

## 5. Quy tắc lập lịch đề xuất

Với một điểm `P`, một ngày `D` và lượt ghé dự kiến `[s, s + dur)`:

### Bước 1 — Ngày `D` có ghé được không? (cứng)

```
if P có rule ONLY_OPEN:
    D phải rơi vào một lần diễn ra của rule (mục 6); nếu không → không ghé được ngày D
    khoảng mở ngày D = [rule.start, rule.end) hoặc [00:00, 24:00) nếu rule không có giờ
else:
    day = openingDays[thứ của D]
    CLOSED  → không ghé được
    UNKNOWN → THIẾU DỮ LIỆU: không xếp; báo "chưa có giờ mở cửa"
    OPEN    → khoảng mở = day.intervals
```

### Bước 2 — Lượt ghé có vừa giờ mở không? (cứng)

- `dur = suggested`, hoặc co về `minimum` khi lịch chật. Không bao giờ ngắn hơn `minimum`.
- Nếu `minimum` là `null`: thiếu dữ liệu. Báo ra, không tự đặt.
- `[s, s + dur)` phải nằm **trọn trong một** khoảng mở. Không được vắt qua hai khoảng, như qua giờ nghỉ trưa.
- Nếu là đèo (`isMountainPass`): đoạn lái qua phải kết thúc trước hoàng hôn. Dùng mốc hoàng hôn planner đang dùng.

### Bước 3 — Chấm điểm mềm (chọn giờ đẹp nhất)

```
overlap(a, b) = số phút giao nhau
áp dụng khung w trong tháng m nếu w.months rỗng hoặc chứa m

bestFit  = max over BEST w  [ overlap(visit, w) / min(dur, w.end - w.start) ]   // 0..1
avoidHit = sum over AVOID w [ overlap(visit, w) / dur ]                         // 0..1

score = 3.0 * bestFit
      - 4.0 * avoidHit
      + 2.0 * (D là ngày HIGHLIGHT và visit giao [rule.start, rule.end) hoặc cả ngày)
      + 0.5 * (bestMonths chứa tháng của D)
```

- Trọng số chỉ là gợi ý. Nên để `AVOID` nặng hơn `BEST`: tránh giờ xấu quan trọng hơn trúng giờ đẹp.
- Không có `timeWindows` thì không có điểm cộng hay trừ. Không được suy giờ đẹp từ `bestVisitTime`.
- Khi nhiều điểm tranh cùng một khung đẹp, ưu tiên điểm có khung ngắn, hiếm hoặc chỉ diễn ra ngày đó (chợ phiên, lịch đặc biệt). Điểm 24/7 có nhiều khung thì dễ dời hơn.

### Bước 4 — Giải thích cho người dùng

Với mỗi điểm đã xếp, nói giờ và lý do:

- giờ trúng khung `BEST` → dùng `reason` của khung đó;
- ngày trúng dịp → dùng `label` + `note` của rule;
- bị buộc vào giờ `AVOID` → nói rõ là lịch chật và trích `reason` của khung tránh;
- thêm `visitNotes` khi liên quan (đặt trước, giấy phép, áo ấm).

Không hứa giá vé hay giờ chưa xác minh. Dữ liệu thiếu thì nói thiếu.

## 6. Tính ngày diễn ra của lịch đặc biệt

### EVERY_N_DAYS (chợ phiên theo chu kỳ)

```
k = số ngày dương lịch từ anchorDate đến D (có thể âm)
D là ngày họp  ⇔  ((k mod N) + N) mod N == 0
```

Ví dụ Phố Cáo (`N = 6`, `anchorDate = 2026-12-02`):

| Ngày | Kết quả |
|---|---|
| 2026-11-26 | Có phiên |
| 2026-12-02 | Có phiên |
| 2026-12-08 | Có phiên |
| 2026-12-14 | Có phiên |
| 2026-12-05 | Không có phiên |

Phiên rơi xen kẽ vào ngày Tuất và ngày Thìn. Docx xác nhận ngày 02/12/2026 có phiên.

### LUNAR_YEARLY (lễ, chợ theo âm lịch)

- Cần **bảng hoặc hàm chuyển âm–dương lịch tất định theo múi giờ UTC+7** (lịch Việt Nam). Trong repo **chưa có**.
- Không được để mô hình ngôn ngữ tự nhẩm ngày âm.
- `month` là tháng âm **thường**. Tháng nhuận không tính là lần diễn ra.
- Ngày bắt đầu = dương lịch của `day/month` âm năm đó. Kéo dài `durationDays` ngày dương liên tiếp.
- Nếu tháng âm năm đó chỉ có 29 ngày mà `day = 30`: năm đó không có lần diễn ra. Phải báo ra, không dời sang ngày khác.

Ví dụ kiểm tra: Khâu Vai `26/3` âm, 2 ngày, rơi vào **12–13/05/2026** (docx ghi đúng như vậy).

### SOLAR_YEARLY

Lấy `day/month` dương lịch mỗi năm, kéo dài `durationDays` ngày. `29/2` chỉ có vào năm nhuận.

## 7. Ví dụ dữ liệu thật (DB dev)

**Dốc Thẩm Mã**: đèo 24/7, có cả khung đẹp lẫn khung tránh.

```json
{
  "openingDays": "7 × OPEN 00:00–24:00",
  "minimumDurationMinutes": 10, "suggestedDurationMinutes": 20, "isMountainPass": true,
  "timeWindows": [
    { "kind": "AVOID", "start": "00:00", "end": "07:30", "months": [], "reason": "Hạn chế đi quá sớm: sương mù còn giăng kín, mặt đường ẩm trơn, khó quan sát con dốc" },
    { "kind": "BEST",  "start": "08:00", "end": "10:30", "months": [], "reason": "Sương tan bớt, nắng còn dịu; tầm nhìn thoáng, bao quát trọn 9 khúc cua" },
    { "kind": "BEST",  "start": "14:30", "end": "16:30", "months": [], "reason": "Nắng chiều đổ bóng lên vách núi đá tai mèo; hợp chụp ngược sáng, hoàng hôn sớm" },
    { "kind": "AVOID", "start": "17:00", "end": "24:00", "months": [], "reason": "Trời tối nhanh, sương mù dày từ khoảng 17:00; cua gấp, hẹp, vực sâu" }
  ],
  "scheduleRules": []
}
```

**Chợ tình Khâu Vai**: chỉ mở theo âm lịch.

```json
{
  "openingDays": "7 × CLOSED",
  "timeWindows": [],
  "scheduleRules": [{
    "kind": "LUNAR_YEARLY", "effect": "ONLY_OPEN", "label": "Chợ tình Khâu Vai",
    "intervalDays": null, "anchorDate": null, "month": 3, "day": 26, "durationDays": 2,
    "start": null, "end": null,
    "note": "Chiều và đêm 26/3 âm lịch đông vui nhất; sáng 27/3 hợp tham quan, chụp ảnh, xem hoạt động văn hóa, dân ca. Năm 2026 rơi vào 12–13/5/2026."
  }]
}
```

**Làng Phố Cáo**: chợ phiên chu kỳ 6 ngày, dịp nên ghé.

```json
{
  "openingDays": "7 × OPEN 00:00–24:00",
  "timeWindows": [
    { "kind": "BEST",  "start": "07:00", "end": "09:00", "months": [], "reason": "Dạo chợ phiên (ngày có phiên, đông nhất 7:00–9:00), ăn sáng địa phương, chụp ảnh khi sương núi còn vương nhẹ" },
    { "kind": "AVOID", "start": "17:00", "end": "24:00", "months": [], "reason": "Sau 17:00 sương xuống nhanh, tầm nhìn hạn chế; tránh đi đèo núi khi trời tối" }
  ],
  "scheduleRules": [{
    "kind": "EVERY_N_DAYS", "effect": "HIGHLIGHT", "label": "Chợ phiên Phố Cáo",
    "intervalDays": 6, "anchorDate": "2026-12-02", "month": null, "day": null, "durationDays": 1,
    "start": "05:00", "end": "09:00",
    "note": "Docx (phần Bổ sung) xác nhận 02/12/2026 có phiên; chợ lùi họp ngày Thìn và ngày Tuất. ..."
  }]
}
```

**Chợ phiên Mèo Vạc**: chợ theo thứ cố định, ghi bằng giờ hằng tuần.

```json
{ "openingDays": "SUNDAY OPEN 05:00–11:00; các ngày khác CLOSED",
  "timeWindows": [
    { "kind": "BEST", "start": "06:00", "end": "07:00", "months": [], "reason": "Không khí dịu mát, nắng sớm xuyên sương; dạo khu ăn sáng, chụp ảnh đầu ngày" },
    { "kind": "BEST", "start": "07:00", "end": "09:00", "months": [], "reason": "Chợ đông đúc nhất, đủ khu nông sản, thổ cẩm, thảo dược và gia súc" } ] }
```

**Phố cổ Phố Bảng**: giờ mở khác nhau theo thứ.

```json
{ "openingDays": "WEDNESDAY OPEN 06:00–22:30; các ngày khác OPEN 05:30–21:30" }
```

## 8. Hiện trạng dữ liệu dev (ảnh chụp ngày 03/12/2026; dữ liệu có thể đã đổi qua admin, luôn đọc DB thật)

- **Tổng:** 38 điểm, 37 đang hiển thị. Không điểm nào có ngày `UNKNOWN`.
- **Khung giờ:**
  - 7 điểm chưa có khung giờ:
    - Chợ tình Khâu Vai ×2: không cần, vì đã có lịch âm.
    - Thị trấn Mèo Vạc, Hang Lùng Khúy, Lô Lô Chải, Pả Vi Thượng, Đèo Mã Pì Lèng: docx chỉ ghi "trước 8:30", "sáng sớm", không đủ giờ đầu và cuối. Lý do vẫn nằm trong `bestVisitTime`.
  - 7 điểm có khung `AVOID`.
  - 3 điểm có lịch đặc biệt: Khâu Vai ×2, Phố Cáo.
- **Thời lượng:** 4 điểm thiếu, gồm Cao nguyên đá Đồng Văn ×3 (là vùng chứ không phải một điểm dừng) và một bản ghi Khâu Vai.
- **Tháng đẹp:** 29 điểm còn trống `bestMonths`, tức là chưa biết.
- **Ước lượng, không phải docx:** Núi Cấm (khung giờ, thời lượng, tháng) và Tây Côn Lĩnh (thời lượng, tháng). Đã ghi rõ trong `visitNotes` và `reason`.
- **Pả Vi Thượng:** thời lượng 20–45 phút quá ngắn so với tuyến đi bộ 5 km mỗi chiều. Chưa sửa vì docx không có số.

## 9. Điểm nối vào code hiện có (chỉ để tham khảo; phần này do người làm AI quyết định)

- `apps/web/src/modules/trip-planner/planner-candidates.ts`: `select` các trường điểm đến cho planner (dòng ~48), và `parseBestVisitWindow`.
  - Hàm này chỉ lấy **khoảng giờ đầu tiên khớp mẫu** trong `bestVisitTime`, làm một cửa sổ đẹp duy nhất để cộng điểm mềm.
  - Nếu không có khoảng nào, nó suy theo từ khóa: "sáng sớm / săn mây / bình minh" → 05:00–08:30, "chiều muộn / hoàng hôn" → 15:00–18:00, "buổi sáng" → 07:30–11:30, "buổi chiều" → 13:30–17:30.
  - Hàm không biết khung `AVOID`, khung theo tháng hay lịch đặc biệt. Nên thay nó bằng `timeWindows`.
  - Trong lúc chưa thay, `bestVisitTime` trên dev đã được sắp câu (03/12/2026) sao cho khoảng đầu tiên là giờ đẹp chính. Khi nhập điểm mới, cũng nên viết giờ đẹp chính lên đầu đoạn văn.
  - Kiểm tra trên 38 điểm (03/12/2026): 29 điểm hàm đọc ra trùng một khung `BEST`. 9 điểm còn lại:
    - Chợ Mèo Vạc và Bắc Sum: hàm đọc ra một khoảng gộp hai khung đẹp liền nhau.
    - Thị trấn Mèo Vạc, Hang Lùng Khúy, Lô Lô Chải, Pả Vi Thượng, Mã Pì Lèng: không có khung giờ, hàm suy từ từ khóa và kết quả khớp ý docx.
    - Khâu Vai ×2: đóng cả tuần, chỉ mở theo lịch âm.
- `apps/web/src/modules/trip-planner/hybrid-optimizer/single-day-dp.ts`: dùng cửa sổ đó để chấm điểm (dòng ~277), và có sẵn kiểm tra đèo sau hoàng hôn (Tier 2).
- `apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts`: công cụ đọc thông tin một điểm (giờ mở, thời lượng, giá vé, `bestVisitTime`, `visitNotes`). Có thể trả thêm `timeWindows` và `scheduleRules`.
- Validator giờ mở cửa: giữ tất định. Lịch `ONLY_OPEN` và trạng thái `UNKNOWN` phải đi qua validator, không để mô hình ngôn ngữ tự quyết.
