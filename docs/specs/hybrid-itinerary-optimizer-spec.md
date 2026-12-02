# Spec: Tối Ưu Hóa Hành Trình Lai Hai Tầng (*HaGiang-HybridOpt*), Tái Xếp Lịch In-Trip Bằng Bitmask DP & Chỉ Mục Không Gian PostGIS

- **Trạng thái:** `ready-for-agent` (đã chốt toàn bộ quyết định Q1–Q13 qua `/grill-with-docs` ngày 2026-12-02; ADR-67)
- **Đợt triển khai:** Đợt 1 — Nâng cấp lõi thuật toán tối ưu, tái xếp lịch In-Trip và hạ tầng không gian PostGIS để kiểm thử luồng thực tế và tinh chỉnh giao diện *(Đợt 2 — Bộ thực nghiệm đối chứng `HaGiang-TravelBench` chuẩn TravelPlanner cho Chương 5 RQ2 được tách sang phiên tiếp theo sau khi chốt luồng & UI)*.
- **Cơ sở học thuật & nội bộ:**
  - Google Research (Alex Zhai & Pranjal Awasthi, 06/2025), *"Optimizing LLM-based trip planning"*
  - TravelPlanner (Jian Xie et al., ICML 2024 Spotlight, `arXiv:2402.01622`)
  - Phân tích chuyên sâu: [25-itinerary-planning-depth-and-optimization-research-2026-12-02.md](../analysis/25-itinerary-planning-depth-and-optimization-research-2026-12-02.md)
  - Thuật ngữ chuẩn: [GLOSSARY.md](../../GLOSSARY.md) · Quyết định kiến trúc: [ADR-67](../decisions.md)

---

## Problem Statement

Du khách lập hành trình Hà Giang (qua hội thoại hoặc biểu mẫu) và điều chỉnh hành trình khi đang đi trên đường (In-Trip) đang gặp năm hạn chế trực tiếp về chất lượng lịch trình và độ tin cậy hệ thống:

1. **Thứ tự điểm mù trước khung giờ mở cửa và đặc thù thời gian:** Bộ xếp tuyến hiện tại chỉ tối ưu quãng đường km thuần túy, bỏ qua lịch mở cửa theo thứ (ví dụ Chợ phiên Đồng Văn và Chợ phiên Mèo Vạc chỉ họp sáng Chủ nhật), khung giờ đẹp (săn mây bình minh `05:00`, ánh sáng quang trưa), và tháng đẹp theo mùa. Khi điểm đến rơi vào sai ngày hoặc đến sau giờ đóng cửa, lịch bị báo lỗi và hệ thống chỉ biết xóa bỏ điểm đó thay vì dời sang ngày/khung giờ phù hợp.
2. **Chưa chủ động tránh rủi ro đường đèo sau hoàng hôn, thời tiết xấu và vượt ngân sách trong lúc lập lịch:** Dữ liệu đường đèo nguy hiểm và tháng mùa đẹp đã tồn tại trong danh mục nhưng chỉ xuất hiện như cảnh báo sau khi lịch đã xong. Dự báo thời tiết chỉ hoán vị cục bộ trong giới hạn hẹp sau khi xếp lịch. Ngân sách trần chỉ được kiểm tra hậu kiểm ở bảng chi phí ước tính mà không tham gia tối ưu chi phí vé tham quan và quãng đường xăng đi vòng.
3. **Sửa lỗi chỉ biết cắt gọt phá hủy, thiếu thay thế thông minh:** Khi một ngày bị quá giờ, dính mưa lớn, hoặc vượt ngân sách, hệ thống chỉ xóa điểm yếu nhất hoặc rút ngắn thời lượng, chưa có cơ chế chọn một `Substitute destination` (điểm thay thế) phù hợp sở thích, gần tuyến, trong nhà hoặc có chi phí thấp hơn.
4. **Tái xếp lịch trong chuyến đi (In-Trip) vẫn để mô hình ngôn ngữ tự đoán giờ:** Khi phát sinh sự cố giữa hành trình với vị trí hiện tại và điểm kết thúc bắt buộc theo thời hạn, mô hình ngôn ngữ tự bịa mốc giờ bắt đầu thay vì để thuật toán tối ưu thứ tự và tính giờ khả thi cho phần lịch còn lại; khi quá giờ cũng không có gợi ý lược điểm có căn cứ toán học cho du khách chọn nhanh.
5. **Hạ tầng truy vấn không gian và bộ đệm định tuyến chưa khép kín:** PostGIS đã được bật nhưng chưa có cột tọa độ không gian, chỉ mục GIST hay câu truy vấn lân cận thật; đồng thời vòng sửa lịch nhiều lượt gọi lặp lại dịch vụ định tuyến ngoài cho những chặng không hề thay đổi.

---

## Solution

Xây dựng một lõi **Itinerary optimization (tối ưu hóa hành trình)** tất định thống nhất phía máy chủ theo kiến trúc **lai hai tầng** (Two-Stage Hybrid Optimization), kế thừa nguyên vẹn **Itinerary validation (kiểm tra tính hợp lệ)** độc lập ba giá trị và bổ sung truy vấn không gian PostGIS thật:

1. **Một lõi tối ưu phía máy chủ, hai bộ tạo `Initial seed` theo màn hình:** Luồng hội thoại dùng mô hình ngôn ngữ làm bộ chọn hạt giống ngữ nghĩa theo sở thích tự nhiên; luồng biểu mẫu dùng bộ chọn hạt giống tất định không tốn token. Cả hai cùng đi qua một lõi tối ưu duy nhất gồm hai tầng:
   - **Tầng 1 — Tối ưu chính xác từng ngày có khung giờ (Exact Single-Day Time-Windowed Bitmask DP):** Tìm thứ tự và mốc giờ tối ưu cho tối đa 8 lượt tham quan trong một ngày, kiểm tra đồng thời giờ mở cửa theo thứ dương lịch, thời gian chạy xe đã hiệu chỉnh tốc độ đường đèo, chính sách nghỉ dọc đường, đệm chụp ảnh, nghỉ trưa linh hoạt và khung giờ từng ngày, đồng thời tối ưu tránh đi qua đường đèo sau hoàng hôn, tránh thời tiết xấu và ưu tiên giờ ghé đẹp / đúng mùa.
   - **Tầng 2 — Tìm kiếm cục bộ đa ngày kèm tập điểm thay thế (Multi-Day Local Search + Substitute Pool):** Tối ưu toàn chuyến trong ngân sách thời gian tính toán cục bộ (không gọi API mạng) bằng các phép dời điểm giữa các ngày, hoán đổi điểm giữa hai ngày, thay thế bằng `Substitute destination`, lấp thời gian trống và co giãn thời lượng — luôn bảo vệ tuyệt đối `Required stop`, `Locked day` và `Night-area preference`.
2. **Phân tầng mục tiêu 3 cấp minh bạch:** Tầng 1 ưu tiên tuyệt đối ràng buộc cứng (Validator vẫn là trọng tài cuối cùng độc lập); Tầng 2 áp phạt mềm rất nặng cho đường đèo sau hoàng hôn, mưa bão ở điểm ngoài trời và vượt ngân sách tuyến (chi phí vé + xăng đi vòng) để thuật toán luôn tránh hễ còn phương án khả thi, nhưng không khóa cứng nút lưu chuyến khi bất khả kháng; Tầng 3 tối ưu độ phù hợp sở thích, độ bám sát hạt giống ban đầu, mùa đẹp, giờ đẹp, độ dài đường đi và cân bằng ngày.
3. **Tái xếp lịch trong chuyến đi (`In-trip day rescheduling`) bằng Bitmask DP:** Tái sử dụng trực tiếp Tầng 1 Bitmask DP cho các lượt chưa qua giờ trong ngày hôm nay tính từ vị trí hiện tại tới hạn điểm kết thúc bắt buộc, giữ bất biến 100% `Elapsed visit` và các giờ người dùng tự chốt. Khi không thể đi hết mọi lượt còn lại kịp thời hạn, hệ thống không tự xóa lượt mà trích xuất trực tiếp các **`DP drop option`** (phương án lược điểm tối ưu từ chính bảng DP đã tính) để du khách chọn nhanh.
4. **Hạ tầng PostGIS thật & bộ đệm định tuyến theo phiên:** Bổ sung cột địa lý chuẩn WGS84 kèm trigger tự đồng bộ và chỉ mục không gian GIST cho bảng điểm đến, dùng truy vấn bán kính và lân cận gần nhất cho tập điểm thay thế và xếp hạng ứng viên In-Trip (tự fallback mượt khi chạy không có CSDL); bổ sung bộ đệm định tuyến theo lượt lập lịch để triệt tiêu các lời gọi định tuyến ngoài bị lặp.
5. **Minh bạch quan sát cho kiểm thử & hội đồng:** Ghi nhận đầy đủ dấu vết tối ưu (điểm trước/sau, các phép biến đổi đã áp dụng, trạng thái DP, thời gian xử lý, truy vấn không gian) vào màn hình giám sát AI của Quản trị viên, trong khi giữ lời văn với du khách tự nhiên, không lộ thuật ngữ nội bộ.

---

## User Stories

### Lập lịch hai tầng & Khung giờ mở cửa
1. As a traveler planning a trip spanning a Sunday, I want Sunday-only markets such as Chợ phiên Đồng Văn or Chợ phiên Mèo Vạc to be automatically relocated to Sunday morning instead of being dropped or causing a closed-venue error, so that I can actually attend the market.
2. As a traveler planning a trip with early-morning cloud-hunting viewpoints, I want the optimizer to sequence sunrise viewpoints into early open slots within my day window, so that I arrive at the optimal viewing time without breaking opening hours.
3. As a traveler using either the conversational assistant or the trip requirement form, I want both flows to run through the same deterministic two-stage server optimizer, so that itinerary quality, loop coherence, and safety standards are consistent across the entire app.
4. As a traveler whose trip dates do not include Sunday but who explicitly asked for a Sunday-only market as a `Required stop`, I want the system to preserve my required stop and clearly report the opening-hours conflict rather than silently deleting or replacing it, so that I can decide whether to shift my trip dates or remove the stop.
5. As a traveler requesting a `Locked day`, I want the optimizer to keep the exact stops assigned to that day untouched while still optimizing the other unlocked days, so that my explicit day plan is always respected.
6. As a traveler stating a `Night-area preference`, I want multi-day local search to preserve my requested overnight area anchor when reordering or swapping other stops, so that my chosen sleep town is not disrupted.
7. As a traveler who has excluded certain places (`Excluded destination`), I want neither stop filling nor substitution to ever re-introduce an excluded destination, so that my rejections remain respected across revisions.

### An toàn đường đèo, Thời tiết, Mùa đẹp & Giờ ghé tối ưu
8. As a traveler riding over mountain passes (`isMountainPass`), I want the optimizer to schedule mountain-pass visits and transits before local sunset whenever any daytime sequence exists, so that I avoid dangerous night riding on mountain roads.
9. As a traveler facing forecast rain or fog on one day of a multi-day trip, I want the optimizer to swap outdoor stops to drier days or substitute non-required outdoor stops with suitable indoor/sheltered alternatives, so that my trip stays enjoyable without adding severe detours.
10. As a traveler facing unavoidable province-wide bad weather across every trip day, I want the system to still produce the best feasible itinerary with clear `Weather advisory` notices and allow me to save the trip, so that probabilistic forecasts never deadlock my planning.
11. As a traveler visiting during a specific month, I want the optimizer to favor destinations whose peak season (`bestMonths`) matches my travel month when selecting fillers or substitutes, so that my itinerary highlights seasonal landscapes like buckwheat flowers, ripe terraces, or cloud season.
12. As a traveler visiting scenic stops with documented best viewing periods (`bestVisitTime`), I want the single-day scheduler to prefer placing visits inside those preferred light/weather windows when feasible, so that the experience feels curated like a local guide's plan.

### Thay thế điểm thông minh & Tối ưu ngân sách
13. As a traveler with a tight trip budget cap, I want the optimizer to reduce itinerary-attributable costs by preferring lower-ticket or free substitutes and trimming fuel-wasting detours, so that my trip moves closer to my budget without silently downgrading my chosen lodging, meal, or vehicle rental tier.
14. As a traveler whose non-required AI-suggested stop causes an opening-hours conflict, overtime violation, or budget overrun, I want the server optimizer to automatically replace it with a feasible `Substitute destination` matching my interests and route corridor, so that I get a complete, valid itinerary instead of an empty afternoon.
15. As a traveler whose proposal had automatic substitutions or day relocations applied, I want the assistant to explain what was adjusted in natural language using real destination names and zero internal technical jargon, so that the plan feels transparent and helpful.
16. As a traveler with an unrealistically low budget cap relative to fixed lodging/transport estimates, I want the system to minimize route costs as much as possible, clearly display the remaining over-budget amount and savings options, and still allow saving if schedule constraints pass, so that estimated prices never falsely block a valid route.

### Tái xếp lịch trong chuyến đi (In-Trip Bitmask DP & Gợi ý lược điểm)
17. As an ongoing traveler reporting an `In-trip incident` with my current GPS or manual location, I want the server to deterministically re-order and recompute start times for all remaining non-elapsed visits today instead of letting the language model guess clocks, so that my updated day schedule is physically reachable.
18. As an ongoing traveler with completed/past visits (`Elapsed visit`), I want in-trip day rescheduling to keep every elapsed visit strictly immutable, so that my trip history is never corrupted.
19. As an ongoing traveler who explicitly specifies a fixed time for an upcoming stop via `CHANGE_TIME`, I want in-trip rescheduling to respect my pinned start time while optimizing the other unpinned remaining visits around it, so that explicit appointments are honored.
20. As an ongoing traveler who sets a `mandatoryEndpoint` with a deadline, I want in-trip day rescheduling to keep that endpoint last and find a sequence reaching it on or before the deadline whenever one exists, so that I make my bus, check-in, or evening rendezvous on time.
21. As an ongoing traveler whose remaining stops cannot all fit before the `mandatoryEndpoint` deadline under any valid order, I want the system NOT to silently delete stops from my saved itinerary, and instead return concrete `DP drop option` recommendations showing which stop(s) to drop and the resulting arrival time, so that I can decide quickly while keeping full control of my trip.

### Không gian địa lý PostGIS, Hiệu năng & Giám sát
22. As a traveler seeking nearby substitutes or in-trip alternatives, I want the system to query nearby catalog destinations using PostGIS geodesic distance and spatial indexing within a sensible corridor radius (automatically falling back to the full catalog in sparse areas), so that spatial candidate retrieval is accurate and fast.
23. As a traveler whose initial route estimates diverge from live road routing on winding mountain roads, I want the system to feed the newly fetched real leg durations back into one bounded optimization pass while reusing already-verified legs from a request-scoped cache, so that real-route surprises are repaired cleanly without redundant external API calls.
24. As an Admin or thesis evaluator inspecting a planning session in AI Tool Trace, I want to see the full optimization trace (initial vs. final score, tier penalties resolved, accepted relocate/swap/substitute/fill moves, DP states evaluated, solver runtime in milliseconds, and PostGIS/cache usage), so that I can verify and demonstrate the deterministic algorithmic contribution behind every generated itinerary.
25. As a developer maintaining the catalog, I want updating a destination's latitude or longitude through existing CRUD workflows to automatically synchronize its PostGIS geography column and spatial index at the database level, so that spatial data never drifts out of sync.

---

## Implementation Decisions

### 1. Kiến trúc lõi thống nhất (`HaGiang-HybridOpt`) & Ranh giới trách nhiệm
- **Quy về một lõi tối ưu phía máy chủ (Q12):**
  - Màn hội thoại (TripSage Chat) dùng mô hình ngôn ngữ làm **Semantic Seed Selector** để chuyển yêu cầu ngôn ngữ tự nhiên thành `Initial seed` (tập điểm khởi tạo) + điểm bắt buộc + ràng buộc nghỉ đêm + ngân sách.
  - Màn biểu mẫu (Form Planner) dùng **Deterministic Seed Selector** hiện có để sinh `Initial seed` từ các trường cấu trúc mà không gọi mô hình ngôn ngữ.
  - Cả hai luồng cùng gọi vào một mô-đun lõi tối ưu hai tầng duy nhất thuộc nhóm `trip-planner`, và sau đó đều đi qua **Constraint Validator** ba giá trị độc lập (giữ nguyên 100% quy tắc fail-closed hiện có).
- **Công tắc chế độ nội bộ (`v1 | v2`):** Bộ sắp xếp tuyến hỗ trợ tùy chọn chế độ `v1` (luồng 2-opt/Or-opt + DP cắt chuỗi 1D hiện có) và `v2` (mặc định — bộ tối ưu hai tầng mới) để giữ khả năng kiểm chứng hồi quy và phục vụ Ablation Study ở Đợt 2 mà không tách nhánh mã nguồn.
- **Nạp tri thức miền vào ứng viên lập lịch:** Mở rộng cấu trúc ứng viên lập lịch (`PlannerCandidate`) với hai thuộc tính tùy chọn đã có sẵn trong CSDL: đánh dấu đường đèo (`isMountainPass`) và danh sách tháng đẹp (`bestMonths`), đồng thời bổ sung hàm phân tích chuỗi `bestVisitTime` thành khung giờ ưu tiên mềm (giữ hoàn toàn tùy chọn để tương thích ngược toàn bộ dữ liệu kiểm thử cũ).

### 2. Tầng 1 — Exact Single-Day Time-Windowed Bitmask DP
- Áp dụng trên tập điểm của một ngày (tối đa 8 điểm/ngày theo giới hạn hiện hành).
- **Trạng thái & chi phối Pareto:** Với mỗi `(mask, lastIndex)`, duy trì tối đa **2 nhãn Pareto không trội nhau**:
  1. Nhãn **kết thúc sớm nhất** (ưu tiên tính khả thi cho các điểm còn lại có khung đóng cửa sớm).
  2. Nhãn **điểm chất lượng ngày cao nhất** (ưu tiên khung giờ đẹp, đúng mùa, né đèo tối và né thời tiết xấu).
- **Hàm chuyển trạng thái đồng nhất tuyệt đối với bộ lập lịch & Validator:** Tái sử dụng đúng quy tắc `dayWindow` (`05:00–21:00`), `openingFor`, trần tốc độ đường đèo (`40/50 km/h`), hệ số quanh co hiệu chỉnh, `driveWithRest` (90'/120'), `scenicBufferMinutes`, `takesLunchAfter` có lookahead và làm tròn bội 5 phút. Cắt nhánh ngay khi vượt giờ đóng cửa hoặc vượt `dayEnd`.
- **Bộ nhớ đệm DP theo ngày:** Lưu kết quả DP theo khóa `(dayIndex, sortedStopIds, prevAnchorKey, lunchMinutes, dayEnd)` để Tầng 2 đánh giá lại các ngày không đổi trong $O(1)$.

### 3. Tầng 2 — Multi-Day Weighted Set Packing Local Search & Substitute Pool
- **Hàm mục tiêu phân tầng 3 cấp (Q2, Q7, Q13):**
  - *Tầng 1 — Ràng buộc cứng (`-1,000,000`/vi phạm):* điểm không xếp được/đóng cửa, thiếu `Required stop`, vi phạm `Night-area preference`, ngày tham quan rỗng vô lý, chặng về vượt nửa đêm (khi dùng đồng hồ hệ thống).
  - *Tầng 2 — Ràng buộc an toàn, thời tiết và ngân sách (`-10,000` đến `-5,000`):* đi qua điểm `isMountainPass` sau hoàng hôn (`-10,000`), điểm `isOutdoor` rơi vào cảnh báo mưa/sương mù/gió lớn (`-8,000`), phần chi phí vượt `budgetCap` tính trên chi phí tuyến (vé tham quan + xăng di chuyển, phạt tỷ lệ tới `-5,000`). **Không** thay đổi bất biến của Constraint Validator; không chặn lưu chuyến khi mọi phương án đều bất khả kháng, chỉ giữ cảnh báo/lưu ý rõ ràng.
  - *Tầng 3 — Trải nghiệm & hiệu quả tuyến (thang `±10` đến `±500`):* độ phù hợp sở thích, thưởng bám sát `Initial seed` của LLM (giữ ý định ban đầu theo Google Research 2025), thưởng đúng `bestMonths`, thưởng khớp `bestVisitTime`, phạt trùng loại hình gần nhau, chi phí thời gian chạy xe, phạt đi vòng ngược, phạt ngủ xa thị trấn quá 20 phút, phạt chiều trống.
- **5 toán tử láng giềng cục bộ (tôn trọng bất biến người dùng — Q1, Q8, Q10):**
  1. `IntraDayDP`: gọi Tầng 1 tối ưu lại thứ tự một ngày.
  2. `InterDayRelocate`: dời 1 điểm từ ngày $d_1$ sang ngày $d_2$ (tự cứu Chợ phiên Chủ nhật, giảm tải ngày quá giờ).
  3. `InterDaySwap`: hoán đổi 2 điểm giữa 2 ngày khác nhau (né ngày mưa, gỡ đi vòng liên ngày).
  4. `SubstituteReplace`: **100% phía máy chủ**, chỉ tác động lên điểm **không phải** `Required stop`, **không thuộc** `Locked day` và **không phải** điểm neo `Night-area preference`; chọn `Substitute destination` từ tập ứng viên lân cận (ưu tiên PostGIS trong bán kính 25 km, fallback toàn danh mục khi thưa điểm — Q11) thỏa mãn sở thích, mở cửa hợp lệ, trong nhà (khi né mưa) hoặc vé/quãng đường rẻ hơn (khi vượt `budgetCap`, không tự ý hạ hạng lưu trú/ăn uống/thuê xe của người dùng — Q10).
  5. `ValuePerMinuteFill` & `DurationStretch`: lấp khoảng trống ≥ 45 phút và kéo dài lượt giá trị cao sau khi hết vi phạm.
- **Ngân sách thời gian cục bộ:** Giới hạn cứng thời gian vòng lặp Local Search (~250 ms), hoàn toàn dùng ma trận cache/ước lượng hiệu chỉnh (0 lời gọi API định tuyến ngoài trong quá trình tìm kiếm).
- **Trung thực với `Required stop` (Q8):** Nếu điểm bắt buộc đóng cửa mọi ngày trong khoảng ngày chuyến đi, giữ nguyên điểm để Validator báo `CLOSED` rõ ràng; tuyệt đối không tự xóa hay thay thế.

### 4. Bộ đệm định tuyến theo lượt & Sửa lệch chặng thực tế
- Thêm lớp bọc memoization định tuyến theo phạm vi một yêu cầu lập lịch: chỉ lưu kết quả `VERIFIED`, không cache lỗi tạm thời (`TIMEOUT`/`UNAVAILABLE`), dùng xuyên suốt từ lập lịch ban đầu tới sửa lỗi.
- Khi chặng định tuyến thật từ Stadia/Google sai khác đáng kể so với ước lượng (ví dụ > 1,5 lần) làm phát sinh vi phạm, nạp chặng thật vào bảng tra tạm và chạy tối đa **1 vòng Tầng 2 có giới hạn** trước khi fallback về cơ chế cắt gọt quá giờ (`repairOvertimeItinerary`).

### 5. Tái xếp lịch In-Trip bằng Stage 1 Bitmask DP & `DP drop option` (Q3, Q9)
- Mở rộng mô-đun `in-trip` với bộ lập lịch tất định sử dụng lại **Tầng 1 Bitmask DP** cho ngày hiện tại khi có `request.location`:
  - Giữ bất biến tuyệt đối toàn bộ `Elapsed visit` (vẫn kiểm chứng qua lớp bảo vệ hiện hành).
  - Bắt đầu từ tọa độ hiện tại tại mốc thời gian máy chủ `now` (`Asia/Ho_Chi_Minh`); cố định `mandatoryEndpoint` ở vị trí cuối ngày với ràng buộc đến nơi `<= deadline`.
  - Giữ nguyên mốc giờ cho các lượt có thao tác `CHANGE_TIME` tường minh; các lượt chưa qua giờ còn lại được DP tự tối ưu cả thứ tự lẫn `startMinute`.
  - **Ca không đủ thời gian cho tất cả lượt còn lại (Q9):** Không tự động xóa bất kỳ lượt nào khỏi lịch đã lưu. Giữ đủ các lượt trong bản nháp với thứ tự ít trễ nhất để Validator báo `ENDPOINT_DEADLINE_MISSED`, đồng thời quét trực tiếp bảng DP đã tính (chi phí tính thêm gần như bằng 0) để trích xuất tối đa 3 **`DP drop option`** (các tập con lớn nhất đạt kịp `deadline`, kèm danh sách lượt đề xuất bỏ và giờ dự kiến tới điểm kết thúc) trả kèm trong kết quả cho du khách quyết định nhanh.

### 6. Hạ tầng không gian PostGIS (Q5, Q11)
- **Thay đổi lược đồ CSDL (1 migration bổ sung trên Neon Development; Production do chủ dự án chủ động promote sau):**
  - Thêm trường địa lý chuẩn WGS84 (`geography(Point, 4326)`) trên bảng `destination`, tương thích quy ước cột `Unsupported(...)` hiện có trong schema.
  - Backfill toàn bộ bản ghi hiện có từ `(longitude, latitude)`.
  - Tạo PostgreSQL trigger `BEFORE INSERT OR UPDATE OF latitude, longitude` tự động đồng bộ cột `location` để 100% luồng CRUD điểm đến hiện tại không cần sửa đổi.
  - Tạo chỉ mục không gian `GIST` trên cột `location`.
- **Dịch vụ truy vấn không gian trong mô-đun `destination`:**
  - Cung cấp giao diện truy vấn lân cận dùng `ST_DWithin` (bán kính mặc định 25 km, giới hạn 12 ứng viên) và sắp xếp trắc địa theo `ST_Distance` / toán tử KNN `<->`.
  - Tích hợp vào (a) lấy tập ứng viên thay thế ưu tiên cho `SubstituteReplace` (fallback toàn danh mục nếu vùng thưa điểm không có ứng viên khả thi) và (b) xếp hạng ứng viên lân cận vị trí GPS trong `in-trip` thay cho sắp xếp theo tên ABC.
  - Khi chạy trong môi trường không có kết nối CSDL (unit test offline), tự động fallback minh bạch sang tính khoảng cách Haversine.

### 7. Giám sát & Quan sát dấu vết tối ưu (Q4)
- Xuất đối tượng `OptimizationTrace` có cấu trúc (điểm trước/sau, vi phạm trước/sau, chi tiết số phép `relocate`/`swap`/`substitute`/`fill`/`stretch`, danh sách cặp điểm thay thế, số trạng thái DP đã duyệt, tỷ lệ cache hit, thời gian chạy ms, nguồn ứng viên PostGIS hay fallback).
- Ghi `OptimizationTrace` vào dấu vết công cụ của phiên hội thoại để hiển thị trên màn hình Admin AI Tool Trace và log có cấu trúc của máy chủ.
- Lời văn trả lời du khách trong hội thoại chỉ diễn đạt tự nhiên theo tên địa danh thực tế, tuyệt đối không lộ thuật ngữ thuật toán hay tên hàm nội bộ.

---

## Testing Decisions

### Nguyên tắc viết kiểm thử tốt cho tính năng này
- **Chỉ kiểm thử hành vi quan sát được từ bên ngoài (external behavior), không kiểm thử chi tiết cài đặt nội bộ** (không assert cấu trúc biến tạm hay thứ tự duyệt vòng lặp bên trong DP/Local Search; chỉ assert đầu ra: lịch trình hợp lệ qua Constraint Validator, Chợ phiên rơi đúng sáng Chủ nhật, đèo núi kết thúc trước hoàng hôn, điểm bị khóa không bị đổi, chi phí giảm khi có `budgetCap`, giờ `startMinute` mới thỏa mãn khoảng cách và `mandatoryEndpoint.deadline`, truy vấn PostGIS trả đúng điểm trong bán kính theo thứ tự khoảng cách).
- **Kiểm chứng hồi quy đầy đủ:** Bảo đảm không phá vỡ hợp đồng `PlannerResult`, Validator 4/5 nhóm, cơ chế Save re-validation và toàn bộ bộ test tự động hiện có.

### 3 điểm kiểm thử cao nhất (Testing Seams — đã chốt tại Q6)
1. **Seam 1 — Bộ tối ưu hành trình (`arrangeTripRoute` / `runHybridOptimizer`):**
   - Kiểm thử đầy đủ các kịch bản: (a) Chợ phiên Chủ nhật bị đặt sai ngày được `Relocate` về sáng Chủ nhật; (b) Chợ phiên là `Required stop` trên chuyến không có Chủ nhật được giữ nguyên để Validator báo `CLOSED`; (c) điểm `isMountainPass` được xếp trước hoàng hôn dù tốn thêm vài phút di chuyển; (d) điểm ngoài trời dính mưa được `Swap` sang ngày khô hoặc `SubstituteReplace` bằng điểm trong nhà; (e) `budgetCap` chặt kích hoạt thay thế điểm vé cao / vòng xa mà giữ nguyên hạng lưu trú/ăn uống; (f) bất biến `Required stop`, `Locked day`, `Night-area preference`, `Excluded destination`; (g) hiệu năng DP ≤ 8 điểm/ngày và so sánh chế độ `v1` vs `v2`; (h) bộ đệm định tuyến theo yêu cầu không gọi lặp các chặng đã `VERIFIED`.
2. **Seam 2 — Tái xếp lịch In-Trip (`replanTrip`):**
   - Kiểm thử đầy đủ: (a) với `request.location`, DP tự tối ưu thứ tự và tính `startMinute` khả thi cho các lượt còn lại (không giữ giờ sai do LLM bịa); (b) `Elapsed visit` bất biến tuyệt đối; (c) thao tác `CHANGE_TIME` tường minh giữ đúng giờ người dùng chốt; (d) `mandatoryEndpoint` luôn nằm cuối và đến trước `deadline` khi khả thi; (e) khi không thể đi hết tất cả lượt trước `deadline`, không tự xóa lượt và trả đúng các `DP drop option` khả thi có giờ đến `<= deadline`.
3. **Seam 3 — Truy vấn không gian PostGIS (`findNearbyDestinationsPostGIS`):**
   - Unit test hành vi fallback Haversine khi không có DB và mở rộng toàn danh mục khi bán kính 25 km rỗng.
   - Integration test chạy thật trên Neon Development PostgreSQL xác minh: cột `location`, trigger `BEFORE INSERT OR UPDATE` tự đồng bộ khi cập nhật `latitude`/`longitude`, chỉ mục `GIST` hoạt động, và `ST_DWithin` / `<->` trả đúng thứ tự khoảng cách trắc địa.

### Tiền lệ kiểm thử trong mã nguồn (Prior Art)
- Kiểm thử bộ tối ưu tuyến và mô hình thời gian: bộ test `planner-route` và `planner-weather-preference` trong mô-đun `trip-planner` (dùng bộ tọa độ thật Hà Giang và `fakeRoutes` offline).
- Kiểm thử tái xếp lịch In-Trip: bộ test `replan-service` và `mandatory-endpoint` trong mô-đun `in-trip`.
- Kiểm thử tích hợp PostgreSQL thật trên Neon Development: các bộ test `*.postgres.integration.vitest.test.ts` trong mô-đun `ai` và `admin-users` (có kiểm tra định danh endpoint Development và dọn sạch bản ghi tạm sau khi chạy).

---

## Out of Scope

- **Đợt 2 — Bộ benchmark đối chứng `HaGiang-TravelBench` (Q3):** Dựng bộ 36 kịch bản chuẩn TravelPlanner và chạy thực nghiệm live OpenAI cho 4 cấu hình (`M0`, `M1`, `M2`, `M3`) sẽ được triển khai riêng ở đợt tiếp theo sau khi chủ dự án kiểm thử xong luồng thực tế và hoàn thiện giao diện.
- **Promote migration lên Production:** Migration PostGIS chỉ chạy trên Neon Development trong phạm vi spec này; việc triển khai lên Production do chủ dự án thực hiện riêng.
- **Thay đổi quy tắc Constraint Validator hoặc thêm nhóm chặn mới:** Không thêm nhóm `BUDGET` hay `WEATHER` làm điều kiện chặn lưu chuyến trong Validator; không sửa lược đồ `plannerResultSchema` gây mất tương thích ngược với chuyến đi đã lưu.
- **Bộ giải toán học bên thứ 3 tách dịch vụ (Python OR-Tools / MILP / Z3):** Không bổ sung runtime hay dịch vụ ngoài hệ sinh thái Next.js/TypeScript hiện tại.
- **Tái thiết kế giao diện du khách:** Không thay đổi bố cục màn hình du khách ngoài việc truyền mô tả tự nhiên các điều chỉnh đã tối ưu và hiển thị dấu vết kỹ thuật trong màn hình Admin AI Tool Trace.

---

## Further Notes

- **Giá trị bảo vệ khóa luận:** Spec này khép kín trọn vẹn phần **Đóng góp Thuật toán & Hạ tầng** của khóa luận: (1) kiến trúc tối ưu hai tầng Bitmask DP + Multi-Day Local Search có Substitute Pool bám sát Google Research (06/2025), (2) tái sử dụng bảng Bitmask DP để sinh `DP drop option` cho In-Trip không tốn chi phí tính thêm, (3) đóng triệt để lỗ hổng PostGIS (lỗi #9) bằng cột `geography(Point, 4326)` + trigger + chỉ mục GIST thật, và (4) tạo sẵn công tắc `v1 | v2` để Đợt 2 chạy thực nghiệm Ablation Study chuẩn TravelPlanner (`arXiv:2402.01622`) trên cùng một mã nguồn thật.
- **Handoff triển khai:** Bản spec đã đạt trạng thái `ready-for-agent`. Có thể bắt đầu cài đặt ngay theo thứ tự: (1) Nạp tri thức miền & route cache → (2) Lõi `HaGiang-HybridOpt` (Stage 1 DP + Stage 2 Local Search) → (3) Tích hợp Planner/Chat & In-Trip DP (`DP drop option`) → (4) PostGIS migration & truy vấn không gian → (5) Kiểm thử 3 seam + hồi quy toàn bộ + cập nhật tiến độ.

