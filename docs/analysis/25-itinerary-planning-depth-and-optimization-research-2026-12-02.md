# 25 — Đánh Giá Chiều Sâu Luồng Lập Hành Trình & Hướng Cải Tiến Theo Nghiên Cứu Hybrid LLM–Optimization

- **Ngày nghiên cứu:** 2026-12-02
- **Mục tiêu:** Đánh giá trung thực mức độ đóng góp kỹ thuật/thuật toán của luồng lập hành trình hiện tại trong mã nguồn `KLTN` trước nhận xét của hội đồng (*"hầu như lắp API từ các bên để trả lời người dùng, chưa thể hiện rõ đóng góp"*), đồng thời đề xuất hướng cải tiến có nền tảng khoa học dựa trên hai nguồn nghiên cứu gốc:
  1. **Google Research (06/2025)** — Alex Zhai & Pranjal Awasthi, *"Optimizing LLM-based trip planning"*: https://research.google/blog/optimizing-llm-based-trip-planning/
  2. **TravelPlanner (ICML 2024 Spotlight)** — Jian Xie et al., *"TravelPlanner: A Benchmark for Real-World Planning with Language Agents"*: https://arxiv.org/html/2402.01622v4 (`arXiv:2402.01622`)
- **Phạm vi kiểm chứng:** Đối chiếu trực tiếp trên mã nguồn thực tế trong `apps/web/src/modules/` và schema `packages/db/prisma/schema/`. Phân biệt rạch ròi giữa **code đã cài đặt** và **đề xuất cải tiến mới**.

---

## 1. Chẩn Đoán Trung Thực: Vì Sao Hội Đồng Chê "Chỉ Lắp API"?

Qua kiểm toán toàn bộ luồng lập hành trình trong mã nguồn, nhận xét của hội đồng xuất phát từ **hai nguyên nhân song song**: (A) những đóng góp thật đã có trong code đang bị "chìm" dưới lớp giao tiếp API/Chat dày đặc, và (B) **thực sự tồn tại các khoảng trống cốt lõi về thuật toán tối ưu và thực nghiệm định lượng** khiến hệ thống chưa bật lên được chiều sâu khoa học.

### 1.1. Những gì bạn ĐÃ làm thật trong mã nguồn (không phải chỉ lắp API)

Trái với ấn tượng bề mặt là "gọi OpenAI + Maps rồi trả lời", mã nguồn hiện tại đã có một lớp xử lý tất định và đặc thù miền Hà Giang tương đối công phu:

| Thành phần đã cài đặt | Bằng chứng trong mã nguồn | Giá trị kỹ thuật thực tế |
|---|---|---|
| **Hiệu chỉnh địa hình miền núi & trần tốc độ** | `trip-planner/planner-geography.ts` (`calibrateWindingFactor`, `cappedDurationSeconds`), `destination-travel-cache.ts` | Không tin mù quáng thời gian chạy của Stadia/Google (vốn trả tốc độ 76–91 km/h trên đường đèo). Tự hiệu chỉnh hệ số quanh co theo trung vị từ bảng `destination_travel_time` (mặc định `2.0`, giới hạn `[1.5, 3.5]`) và chặn tốc độ trần (`MOTORCYCLE: 40 km/h`, `CAR: 50 km/h`). |
| **Tối ưu thứ tự vòng cung (2-opt + Or-opt)** | `trip-planner/planner-route.ts:32-68` (`orderRoundTrip`), `planner-order.ts:19-83` (`orderPlannerCandidates`, `untangleRoundTrip`) | Khử đi vòng ngược bằng **2-opt** và **Or-opt** (di chuyển đoạn 1–3 điểm, xuôi/ngược) ưu tiên dùng khoảng cách đường bộ thật đã cache trong `destination_travel_time`. |
| **Quy hoạch động chia ranh giới ngày (DP)** | `trip-origin/journey-planner.ts:282-351` (`balanceJourneyDays`), `trip-planner/planner-day-balance.ts:17-64` (`balancePlannerDays`) | Memoized DP trên trạng thái `(dayIndex, offset)` để cắt chuỗi điểm thành `durationDays` ngày, tối thiểu hóa `(violations, emptyDays, returnExcessCost, softNightPenalty)` rồi tối thiểu hóa tải bậc hai `idleCost² + townCost²` (phạt khi điểm cuối ngày cách thị trấn ngủ trong `OVERNIGHT_TOWN_CENTERS` quá 20 phút). |
| **Bộ lập lịch thời gian & chính sách an toàn** | `trip-planner/planner-engine.ts` (`schedulePlannerDays`, `scenicBufferMinutes`, `takesLunchAfter`, `dayWindow`), `trip-origin/rest-policy.ts` (`driveWithRest`) | Mô hình hóa nghỉ dọc đường theo thời gian lái tích lũy (15 phút — hoặc 10 phút `COMPACT` — sau mỗi 90 phút xe máy / 120 phút ô tô; dừng tham quan ≥ 15 phút thì reset), đệm dừng chụp ảnh cảnh quan (`20%` xe máy / `15%` ô tô, trần 25 phút), khung ngày linh hoạt `05:00–21:00` (ADR-62), chèn nghỉ trưa có kiểm tra lookahead khung giờ mở cửa điểm kế tiếp, và co giãn thời lượng `+15%` cho đoàn ≥ 6 người. |
| **Constraint Validator tất định 3 giá trị** | `trip-planner/planner-validator.ts:6-56`, `trip-validation/trip-validation.ts:137-249` | Tách biệt hoàn toàn khỏi LLM. Áp dụng logic 3 trị `PASS/SATISFIED \| VIOLATION \| INSUFFICIENT_DATA` trên 4 nhóm (`openingHours`, `minimumDuration`, `travelTime`, `scheduleConflict`, thêm `MOBILITY` ở planner). Thiếu dữ liệu hoặc điểm ngoài Google Maps (`EXTERNAL_PLACE_UNVERIFIED`) **tuyệt đối không bao giờ thành PASS**. |
| **Tối ưu mềm theo thời tiết & giờ mặt trời** | `trip-planner/planner-weather-preference.ts:53-260` (`optimizeScheduleForWeather`) | Kết hợp `SunCalc` và dự báo Open-Meteo 16 ngày; phạt điểm ngoài trời kết thúc sau hoàng hôn (`+100`) và cảnh báo mưa/sương mù/gió giật (`+120` ngoài trời / `+80` trong nhà); thử hoán vị trong ngày và đổi ngày nhưng giữ bất biến: **0 vi phạm Validator mới**, không tăng đường quá `min(20%, 30 phút/ngày)` và không phá vòng cung quá `5%`. |
| **Vòng sửa lịch quá giờ tất định** | `tripsage-chat/tripsage-chat-tools.ts:138-315` (`repairOvertimeItinerary`) | Khi lịch vi phạm giờ: (1) bỏ điểm phụ server tự thêm → (2) bỏ điểm giá trị thấp nhất không bắt buộc/không khóa ngủ đêm → (3) rút dần 15 phút mỗi lượt tới `minimumDurationMinutes` → (4) chuyển `COMPACT` rest mode. |

---

### 1.2. Năm lỗ hổng khiến nhận xét của hội đồng LÀ CÓ CƠ SỞ

Nếu đứng ở góc nhìn một giảng viên phản biện khoa học máy tính, 5 điểm sau giải thích chính xác vì sao hệ thống vẫn bị đánh giá là *"lắp API, thiếu chiều sâu đóng góp"*:

1. **Lõi lập lịch là "đường ống chắp vá tuần tự" (Decoupled Greedy Pipeline), chưa giải bài toán tối ưu tổ hợp có khung giờ thực sự (TOPTW):**
   - **Bước chọn điểm (`listDestinations` → LLM):** LLM nhận danh sách phẳng (hiện ~22 điểm công khai, `MAX_CANDIDATES = 64` tại `planner-candidates.ts:24`) và chọn điểm hoàn toàn bằng cảm tính văn bản, không có hàm mục tiêu định lượng hay điểm số ràng buộc.
   - **Bước xếp thứ tự (`orderRoundTrip`):** Chỉ tối ưu **khoảng cách km thuần túy** (`planner-route.ts:40-46`), **hoàn toàn mù** trước `openingDays` (ví dụ Chợ phiên Đồng Văn/Mèo Vạc chỉ mở **Chủ nhật 06:00–12:00**), `bestVisitTime` (săn mây buổi sáng), `bestMonths`, `isMountainPass`, thời tiết, và ngân sách.
   - **Bước chia ngày (`balanceJourneyDays`):** Chỉ cắt biên trên **một chuỗi 1D đã bị khóa thứ tự trước đó**. Nếu thứ tự 1D khiến Chợ phiên Chủ nhật rơi vào Thứ Bảy hoặc chiều muộn, DP cắt chuỗi không thể đảo điểm hay đổi ngày cho riêng điểm đó → rơi vào `UNSCHEDULED`/`VIOLATION` → bị `repairOvertimeItinerary` **xóa bỏ**!
   - **Bước xếp giờ trong ngày (`schedulePlannerDays`):** Xếp tham lam đẩy sớm nhất (ASAP push) từ `morningDepartureMinute`, không tối ưu thời điểm ghé đẹp trong ngày (`bestVisitTime`) hay an toàn đường đèo trước hoàng hôn.

2. **Cơ chế sửa lỗi (`repairOvertimeItinerary`) thuần phá hủy (Destructive Pruning), thiếu cơ chế thay thế (Substitution) và tìm kiếm cục bộ đa ngày:**
   - Khi ngày bị quá giờ hoặc đóng cửa, `repairOvertimeItinerary` (`tripsage-chat-tools.ts:192-299`) chỉ biết **xóa điểm** hoặc **cắt thời lượng tham quan**. Nó không biết tìm **điểm thay thế (substitute)** có sở thích tương đương nhưng gần tuyến hơn / mở cửa đúng ngày hơn / chi phí thấp hơn — điều mà Google Research (2025) coi là cốt lõi của tối ưu hóa lịch trình thực tế.
   - Tương tự, `optimizeScheduleForWeather` (`planner-weather-preference.ts:11-12`) chỉ thử tối đa 6 hoán vị trong ngày và 6 phép đổi nguyên cả ngày, không thực hiện phép `swap` từng điểm đơn lẻ giữa 2 ngày hay `replace` điểm ngoài trời bằng điểm trong nhà khi gặp mưa lớn.

3. **Các trường tri thức miền đặc thù Hà Giang & Ngân sách nằm NGOÀI bộ tối ưu:**
   - Cột `isMountainPass` và `bestMonths` đã có trong DB (`packages/db/prisma/schema/destination.prisma:48-50`), nhưng hiện chỉ được đọc hậu kiểm làm cảnh báo giao diện (`OUT_OF_SEASON`, `PASS_AFTER_DARK`) trong `trip-weather/trip-weather-service.ts:126-144` (`planningAdvisories`). Chúng **hoàn toàn không được nạp vào `PlannerCandidate` (`planner-candidates.ts:39-45`)** nên không tham gia vào hàm mục tiêu xếp tuyến, chọn điểm theo mùa hay tránh đi đèo sau hoàng hôn; tương tự, `bestVisitTime` chỉ được dùng để trả lời văn bản trong `getDestinationInfo` (`tripsage-chat-tools.ts:1422`).
   - Ngân sách (`budgetCap`) và chi phí (`tripsage-cost.ts`) chỉ là **kế toán hậu kiểm (post-hoc estimation)** sau khi lịch đã chốt — không nằm trong hàm mục tiêu hay ràng buộc của bộ lập lịch hoặc Validator (`trip-validation.ts:21` chỉ có 4 nhóm, không có nhóm ngân sách).
   - `PostGIS` đã bật extension nhưng chưa có bất kỳ lời gọi `ST_*` hay cột `geometry/geography` nào (`docs/analysis/review-bao-cao.md`, lỗi #9); truy xuất ứng viên chỉ là `findMany(take: 64)` cộng bảng 11 tên cứng `FEATURED_NAMES` và 7 mảng từ khóa (`planner-candidates.ts:78-85`).

4. **Phân mảnh kiến trúc, gọi API ngoài dày đặc & điểm yếu ở In-Trip / Repair Cache:**
   - Một lượt chat lập lịch trên `/api/ai/chat` có thể quạt ra **6–8 dịch vụ API bên thứ ba**: OpenAI Responses API (tối đa 16 bước), OpenAI Embeddings, Stadia/Google Routes (tối đa 29 chặng), Google Places (tối đa 4 lần từ LLM + 16 lần tự động từ `tripsage-activities.ts`), Open-Meteo, SerpApi Flights/Hotels, Firecrawl (`webSearch`/`fetchPage`), và Petrolimex.
   - Bảng `destination_travel_time` chỉ được nạp offline qua CLI (`populate-destination-travel-time.mts`), chưa có write-through cache lúc chạy; đáng chú ý, `repairOvertimeItinerary` gọi lặp lại `scheduleSelection` qua nhiều vòng sửa **mà không chia sẻ bộ đệm chặng (route leg cache) giữa các vòng**, làm nhân bản số lần gọi API định tuyến ngoài khi lịch bị quá giờ.
   - Luồng **Saved-Trip Edit AI (`trip-assistant-agent.ts`)** và **In-Trip Replan (`in-trip/replan-service.ts`)** vẫn để **LLM tự sinh `startTime`** (còn `autoFixItinerarySchedule` chỉ đẩy giờ tịnh tiến cơ học, không tối ưu lại thứ tự hay khung mở cửa). Đồng thời hệ thống có dấu vết phình kiến trúc qua 3 thế hệ (`tripsage-chat` đang chạy, `assistant-planning` chạy song song trên `/api/ai/planning`, và `assistant-agent-v2` ~30 tệp chưa gắn route production) cùng prompt hệ thống ~40 KB (`tripsage-chat-service.ts`) phải "vá" nhiều ca biên bằng quy tắc chữ.
   - Trong khi đó, các thuật toán tốt nhất của bạn (2-opt/Or-opt, DP, calibrated winding factor, rest policy, Validator) lại nằm rải rác qua 6 module khác nhau, chưa được đóng gói thành một **Optimization Engine** có tên gọi, mô hình toán học và sơ đồ dữ liệu nhất quán.

5. **"Tử huyệt" số 1 trước hội đồng: Không có thực nghiệm định lượng và đối chứng (Zero Empirical Benchmark):**
   - Trong `docs/analysis/review-bao-cao.md` (lỗi #4) đã chỉ rõ: báo cáo đặt mục tiêu đánh giá **RQ1 (RAG)** và **RQ2 (Constraint Validator / Planner so với LLM thuần túy)** nhưng chương 5 **không có một bảng số liệu thực nghiệm đối chứng nào** (chỉ có unit test với fixture hư cấu trong `qa-evaluation.ts` và 9 ca live nhỏ cho RAG).
   - Khi không có bảng số liệu chứng minh *"Pure LLM sai bao nhiêu % và bộ tối ưu của tôi sửa được lên bao nhiêu %"*, hội đồng không có bằng chứng khoa học để công nhận đóng góp của bạn.

---

## 2. Phân Tích Chuyên Sâu 2 Nguồn Nghiên Cứu Gốc

### 2.1. Nguồn 1: Google Research (06/2025) — *"Optimizing LLM-based trip planning"*

- **Nguồn gốc:** Alex Zhai & Pranjal Awasthi (Google Research), blog chính thức đăng ngày 06/06/2025: https://research.google/blog/optimizing-llm-based-trip-planning/ (nền tảng cho tính năng *AI trip ideas in Google Search*).
- **Luận điểm cốt lõi:**
  - Bài toán lập hành trình thực tế là sự giao thoa giữa hai mục tiêu trái ngược: **mục tiêu định tính (qualitative objectives)** — sở thích mơ hồ, gu du lịch, ngữ cảnh đoàn đi, kiến thức thế giới — và **ràng buộc định lượng (quantitative constraints)** — giờ mở cửa thực tế, thời gian di chuyển, cân bằng nhiều ngày, ngân sách.
  - **LLM (Gemini)** rất mạnh ở vế định tính nhưng thất bại nặng ở vế định lượng (xếp bảo tàng sau giờ đóng cửa, đi zíc-zắc). Do đó **không dùng LLM để lập lịch cuối cùng**, mà dùng **kiến trúc lai 2 tầng (Hybrid LLM + Combinatorial Optimization)**:

| Giai đoạn trong Google Research (2025) | Cơ chế thuật toán cụ thể | Đối chiếu với KLTN hiện tại |
|---|---|---|
| **Bước 0 — LLM Draft & Substitutes** | LLM sinh bản nháp sơ bộ gồm danh sách hoạt động, thời lượng gợi ý và mức độ ưu tiên/phù hợp. Song song đó, backend tìm kiếm truy xuất **dữ liệu thật** (opening hours, travel times) và **tập điểm thay thế (substitute activities)**. | KLTN mới có LLM chọn điểm và `pool` toàn danh mục; **chưa có khái niệm độ ưu tiên theo ý định người dùng từ LLM** và **chưa có bước thay thế substitute có định hướng**. |
| **Tầng 1 — Single-Day Optimization (Optimized Dynamic Programming)** | Với tập điểm gán cho **một ngày**, định nghĩa một **Quality Score** dựa trên: (a) tính khả thi tuyệt đối theo giờ mở cửa & thời gian di chuyển (bất khả thi → `score = 0`), và (b) mức độ bám sát kế hoạch/sở thích ban đầu. Vì số hoạt động trong một ngày nhỏ, Google tính **điểm tối ưu chính xác cho từng ngày bằng tìm kiếm vét cạn tối ưu hóa qua Quy hoạch động (DP)** trên tập con/thứ tự điểm của ngày đó. | KLTN **CHƯA CÓ tầng này!** `schedulePlannerDays` chỉ chạy tuyến tính trên thứ tự đã cố định từ `orderRoundTrip` (vốn chỉ nhìn khoảng cách, mù giờ mở cửa). |
| **Tầng 2 — Multi-Day Optimization (Weighted Set Packing + Local Search)** | Phân bổ tập điểm across multiple days để tối đa hóa tổng Quality Score toàn chuyến là một biến thể của bài toán **Weighted Set Packing** (NP-complete). Vì mục tiêu muốn giữ lịch gần với ý định ban đầu của LLM, Google dùng **Local Search heuristics**: xuất phát từ lịch nháp, lặp các bước điều chỉnh cục bộ — như **đổi chỗ hoạt động giữa các cặp ngày (cross-day swap)**, **dời ngày (relocate)**, **thay bằng hoạt động thay thế (substitute)** — mỗi bước chỉ giữ lại nếu tổng điểm tăng, lặp đến khi hội tụ. | KLTN chỉ có DP cắt biên trên **1 chuỗi cố định** (`balanceJourneyDays`) + xóa điểm đơn chiều (`repairOvertimeItinerary`), **chưa có Local Search đa ngày thống nhất** cho phép `swap`, `relocate`, `replace-with-substitute` đồng tối ưu trên cùng một hàm mục tiêu. |

> **Insight quan trọng cho KLTN:** Chính vì Google (công ty sở hữu Gemini và Google Maps) còn phải viết hẳn một lớp **Two-Stage DP + Local Search Optimization** đặt lên trên LLM và Maps API mới đưa được vào sản phẩm thật, điều này **trực tiếp cung cấp cơ sở khoa học vững chắc nhất** để bạn bảo vệ kiến trúc lai trước hội đồng: *API chỉ là nguồn dữ liệu thô (sensing) và ngôn ngữ (interface); trái tim khoa học nằm ở bộ tối ưu tổ hợp giải bài toán ràng buộc thực tế!*

---

### 2.2. Nguồn 2: TravelPlanner (ICML 2024 Spotlight) — `arXiv:2402.01622`

- **Nguồn gốc:** Jian Xie, Kai Zhang, Jiangjie Chen, Tinghui Zhu, Renze Lou, Yuandong Tian, Yanghua Xiao, Yu Su — *"TravelPlanner: A Benchmark for Real-World Planning with Language Agents"*, ICML 2024 Spotlight: https://arxiv.org/html/2402.01622v4.
- **Khung chuẩn đánh giá 2 chế độ:**
  1. **Two-Stage Mode:** Agent phải tự gọi công cụ tìm kiếm thu thập thông tin rồi mới lập kế hoạch (đo cả lỗi gọi tool lẫn lỗi lập kế hoạch).
  2. **Sole-Planning Mode:** Cung cấp sẵn toàn bộ dữ liệu tham chiếu cần thiết để **cô lập và đo thuần năng lực lập kế hoạch đa ràng buộc** của mô hình/thuật toán.
- **Phân loại 2 tầng ràng buộc chuẩn hóa:**
  - **8 Commonsense Constraints (Ràng buộc lẽ thường — ngầm định):**
    1. `Within Sandbox` (không bịa địa điểm/thông tin ngoài CSDL)
    2. `Complete Information` (đủ thành phần ngày/đêm/di chuyển, không để khuyết)
    3. `Within Current City` (hoạt động nằm đúng vùng/khu vực của ngày)
    4. `Reasonable City Route` (tuyến di chuyển hợp lý, không đi vòng ngược vô lý)
    5. `Diverse Restaurants` (không lặp quán ăn)
    6. `Diverse Attractions` (không lặp điểm tham quan)
    7. `Minimum Nights` (tôn trọng ràng buộc lưu trú/đêm nghỉ)
    8. `Non-conflicting Transportation` (phương tiện nhất quán, không xung đột thời gian)
  - **5 Hard Constraints (Ràng buộc cứng — người dùng nêu rõ):**
    1. `Budget` (tổng chi phí ≤ ngân sách trần)
    2. `Room Rule` (quy tắc chỗ ở, ví dụ không hút thuốc/phù hợp trẻ nhỏ)
    3. `Room Type` (loại phòng/hạng lưu trú)
    4. `Cuisine` (yêu cầu ẩm thực)
    5. `Transportation` (ràng buộc phương tiện đi lại)
- **Hệ thống thước đo chuẩn (Evaluation Metrics):**
  - **Delivery Rate:** Tỉ lệ kịch bản sinh ra được lịch đúng cấu trúc trong giới hạn bước/thời gian.
  - **Commonsense Constraint Pass Rate — Micro & Macro:**
    - *Micro:* Tỉ lệ từng ràng buộc riêng lẻ đạt chuẩn trên tổng số kiểm tra.
    - *Macro:* Tỉ lệ kịch bản đạt **đồng thời 100%** mọi ràng buộc lẽ thường.
  - **Hard Constraint Pass Rate — Micro & Macro:** Tương tự cho ràng buộc cứng người dùng nêu.
  - **Final Pass Rate (Chỉ số tối thượng):** Tỉ lệ kịch bản đồng thời thỏa mãn **Delivery + 100% Commonsense (Macro) + 100% Hard Constraints (Macro)**.
- **Bằng chứng thực nghiệm từ bài báo gốc và các công trình nối tiếp:**
  - **Pure LLM / Tool-use agents (TravelPlanner gốc, `arXiv:2402.01622`):** GPT-3.5 / GPT-4 với Direct, CoT, ReAct, Reflexion chỉ đạt **0.6%** Final Pass Rate; GPT-4-Turbo chỉ đạt khoảng **4.4%**; kể cả mô hình suy luận như `o1-preview` ở chế độ Sole-Planning cũng chỉ khoảng **10%**.
  - **LLM-Modulo Framework** (Kambhampati et al., `arXiv:2402.01817`; Gundawar et al., *"Robust Planning with LLM-Modulo Framework: Case Study in Travel Planning"*, `arXiv:2405.20625`): Ghép LLM với external sound verifier/critic vòng lặp → nâng Final Pass Rate lên **~20% (GPT-4-Turbo) đến ~65% (o1-preview)**.
  - **Neuro-Symbolic / Formal Constraint Solvers** (Hao et al., *"Large Language Models Can Solve Real-World Planning Rigorously with Formal Verification Tools"*, `arXiv:2404.11891`): LLM dịch ý định thành ràng buộc hình thức, giao việc tìm lời giải cho bộ giải toán học (SMT/MILP/Combinatorial Solver) → nâng Final Pass Rate lên **93.3% – 97.9%**.

---

## 3. Hướng Cải Tiến Đột Phá Cho Luồng Lập Hành Trình KLTN

Để chuyển hóa bài làm từ *"ứng dụng web gọi API AI + Maps"* thành **một khóa luận có đóng góp khoa học và kỹ thuật rõ nét**, cần triển khai đồng bộ **3 Trụ cột** sau. Tất cả đều tương thích 100% với hợp đồng `PlannerResult`, Constraint Validator và UI hiện có (không cần phá vỡ cấu trúc ứng dụng).

---

### Trụ cột 1 (Đóng góp thuật toán lõi): Xây dựng Bộ Tối Ưu 2 Tầng Lai *HaGiang-TOPTW* (theo Google Research 2025)

Thay vì đường ống tách rời `LLM chọn → 2-opt chỉ nhìn km → DP cắt chuỗi 1D → xóa điểm khi lỗi`, hãy hợp nhất thành một module cốt lõi đặt tên rõ ràng (ví dụ: `apps/web/src/modules/trip-planner/hybrid-optimizer.ts`), giải bài toán **Multi-Day Team Orienteering Problem with Time Windows, Mountain Safety & Budget Constraints (HaGiang-TOPTW)**.

#### 3.1.1. Mô hình hóa toán học tường minh (đưa thẳng vào Chương 3/4 báo cáo)

Cho tập ứng viên điểm đến $V = \{1, \dots, n\}$ có tọa độ, loại hình, giá vé $c_i$, thời lượng tham quan $[d_i^{\min}, d_i^{\text{sug}}]$, tập khung giờ mở cửa theo thứ $W_{i,t} = \{[a_{i,t,r}, b_{i,t,r}]\}$, thuộc tính ngoài trời $\text{out}_i \in \{0,1\}$, đường đèo nguy hiểm $\text{pass}_i \in \{0,1\}$ (`isMountainPass`), tháng đẹp $M_i$ (`bestMonths`), giờ ghé tối ưu $B_i$ (`bestVisitTime`), và ma trận thời gian di chuyển thực tế đã hiệu chỉnh $\tau(i, j, m)$ (từ `destination_travel_time` + `cappedDurationSeconds`).

Với một hành trình $K$ ngày $\mathcal{I} = (S_1, S_2, \dots, S_K)$ (mỗi $S_d$ là một chuỗi có thứ tự các điểm ngày $d$, có tập điểm bắt buộc $V_{\text{req}}$ và ràng buộc ngủ đêm $O_d$):

- **Hàm chất lượng một ngày $Q_d(S_d)$:**
  - Nếu $S_d$ vi phạm bất kỳ ràng buộc cứng nào (đóng cửa, vượt khung `dayWindow(d)`, không đủ `minimumDuration`, thiếu thời gian di chuyển + nghỉ `driveWithRest`, trùng điểm, vi phạm ngày khóa):
    $$Q_d(S_d) = -\infty \quad (\text{hoặc } 0 \text{ theo quy ước Google Research})$$
  - Nếu $S_d$ khả thi (feasible), tính tổng điểm có trọng số:
    $$Q_d(S_d) = \sum_{i \in S_d} \Big( w_{\text{rel}} \cdot r_i + w_{\text{llm}} \cdot \mathbb{I}[i \in V_{\text{LLM}}] + w_{\text{season}} \cdot s_i(\text{month}) + w_{\text{slot}} \cdot b_i(t_i) \Big) - w_{\text{div}} \cdot P_{\text{dup}}(S_d) - w_{\text{travel}} \cdot T_{\text{drive}}(S_d) - w_{\text{idle}} \cdot P_{\text{idle}}(S_d) - w_{\text{town}} \cdot P_{\text{town}}(S_d) - w_{\text{wx}} \cdot P_{\text{weather/sun}}(S_d) - w_{\text{pass}} \cdot P_{\text{pass\_dark}}(S_d)$$
    Trong đó:
    - $r_i$: điểm giá trị + sở thích (`stopValue` + `interestScore` + ngữ nghĩa từ LLM preference weights).
    - $\mathbb{I}[i \in V_{\text{LLM}}]$: phần thưởng bám sát ý định ban đầu của LLM (đúng tinh thần *similarity to initial plan* trong Google Research 2025).
    - $s_i(\text{month})$: thưởng khi tháng đi thuộc `bestMonths` (tận dụng cột `bestMonths` đang bỏ trống!).
    - $b_i(t_i)$: thưởng khi khung giờ ghé $[t_i, t_i + d_i]$ khớp `bestVisitTime` (sáng sớm săn mây, chiều ngắm hoàng hôn, chợ phiên sáng Chủ nhật).
    - $P_{\text{pass\_dark}}(S_d)$: phạt nặng khi lộ trình đi qua điểm có `isMountainPass = true` sau giờ hoàng hôn `SunCalc` (đặc thù an toàn giao thông đèo núi Hà Giang!).
    - $P_{\text{town}}(S_d)$: phạt khi điểm kết thúc ngày $d < K$ cách thị trấn ngủ quá 20 phút (`townCost` hiện có).
    - $P_{\text{weather/sun}}(S_d)$: phạt mưa/sương mù/gió/ngoài trời sau hoàng hôn (tích hợp thẳng thay vì để ở bước hậu xử lý rời rạc).

- **Hàm mục tiêu toàn chuyến $J(\mathcal{I})$:**
  $$\max_{\mathcal{I}} \; J(\mathcal{I}) = \sum_{d=1}^{K} Q_d(S_d) - w_{\text{loop}} \cdot P_{\text{backtrack}}(\mathcal{I}) - w_{\text{budget}} \cdot \max\big(0,\, \text{Cost}(\mathcal{I}) - B_{\max}\big)$$
  với ràng buộc toàn cục: mọi $i \in V_{\text{req}}$ đều xuất hiện đúng 1 lần; không lặp điểm giữa các ngày; thỏa mãn điểm ngủ đêm $O_d$ và chặng về `RETURN`.

#### 3.1.2. Stage 1 — Single-Day Exact Time-Windowed DP (Bitmask DP)

Điểm sáng thuật toán áp dụng trực tiếp từ **Google Research (2025)**:
- Do mỗi ngày tối đa $k \le 8$ điểm (`MAX_STOPS_PER_DAY = 8`), không gian trạng thái của bài toán tìm **thứ tự tối ưu đồng thời thỏa mãn Time Windows** cho tập điểm $A$ trong ngày $d$ là:
  $$\text{dp}[\text{mask}][u] = (\text{earliestEndTime},\; \text{bestScore},\; \text{accumulatedDrive},\; \text{lunched})$$
  - Số trạng thái tối đa: $2^8 \times 8 = 2048$ (thực tế thường 3–6 điểm/ngày → chỉ $2^5 \times 5 = 160$ trạng thái!).
  - **Độ phức tạp:** $O(k^2 \cdot 2^k)$, chạy trong **< 1–2 ms** trên Node.js/TypeScript!
- **Vượt trội hoàn toàn so với code hiện tại:**
  1. Tự động giải được bài toán **Time-Window Sequencing**: nếu ngày Chủ nhật có 4 điểm trong đó có *Chợ phiên Đồng Văn (06:00–12:00)* và *Cột cờ Lũng Cú (07:00–17:00)*, Bitmask DP tự động xếp Chợ phiên đi sáng và các điểm còn lại đi chiều sao cho **vừa khả thi mở cửa, vừa tổng thời gian lái + phạt đèo tối nhỏ nhất**, thay vì bị `orderRoundTrip` xếp mù rồi lỗi!
  2. Tối ưu được cả điểm bắt đầu ngày (từ thị trấn ngủ của ngày trước $d-1$) và kết thúc gần thị trấn ngủ của ngày $d$.
  3. Có memoization theo khóa `(dayIndex, sortedIds, prevEndStopId)` → khi Stage 2 thử hàng trăm bước Local Search, hầu hết các ngày không đổi được đọc lại từ cache trong $O(1)$!

#### 3.1.3. Stage 2 — Multi-Day Local Search với Substitute Pool (Weighted Set Packing)

Xuất phát từ lịch khởi tạo (do LLM chọn hoặc seed từ `selectPlannerDays`), chạy vòng lặp **Steepest-Ascent / First-Improvement Local Search** (có ngân sách thời gian cứng, ví dụ `budgetMs = 300 ms`, không bao giờ gọi thêm API định tuyến vì dùng ma trận `destination_travel_time` + `estimatedRoadKm` đã hiệu chỉnh):

5 toán tử láng giềng (Neighborhood Operators):
1. **`IntraDayReoptimize(d)`**: Gọi Stage 1 Bitmask DP cho ngày $d$.
2. **`InterDayRelocate(s, d1 → d2)`**: Chuyển điểm $s$ từ ngày $d_1$ sang ngày $d_2$ (rất hiệu quả để dời Chợ phiên vào đúng ngày Chủ nhật, hoặc giảm tải ngày quá giờ mà **không phải xóa điểm**!).
3. **`InterDaySwap(s1 ∈ d1, s2 ∈ d2)`**: Đổi chỗ 2 điểm giữa 2 ngày (hiệu quả khi tránh mưa ở ngày $d_1$ bằng cách đổi điểm ngoài trời sang ngày $d_2$ nắng, hoặc đổi điểm xa/gần).
4. **`SubstituteReplace(s_out ∈ d, s_in ∈ Pool \ I)`**: Thay một điểm gây vi phạm / vượt ngân sách / gặp mưa / đi vòng ngược bằng một **điểm thay thế (substitute)** có cùng `category`/`interest` nhưng mở cửa hợp lệ, trong nhà, gần tuyến hơn hoặc vé rẻ hơn! *(Giữ nguyên điểm bắt buộc $V_{\text{req}}$ không bị thay).*
5. **`GreedyInsertOrTrim`**: Khi ngày còn dư quỹ thời gian ≥ 45 phút thì chèn điểm có tỷ số $\Delta Q / \Delta t$ cao nhất; chỉ khi mọi phép `Relocate`/`Swap`/`Substitute` đều không gỡ được vi phạm mới rút thời lượng hoặc bỏ điểm yếu nhất.

Sau khi Local Search hội tụ (thường trong 20–150 ms):
- Gọi **1 lần duy nhất** `resolvePlannerRoutes` (Stadia/Google Routes) cho đúng các chặng liền kề cuối cùng để xác minh bằng dữ liệu thật.
- Nếu có chặng thực tế lệch > 1.5× ước lượng (ví dụ đường đèo vòng thung lũng), cập nhật lại cạnh đó vào ma trận nội bộ và chạy lại **1 vòng Stage 2** (bounded repair, tối đa 1–2 lần) → đưa qua **Constraint Validator** xác nhận cuối cùng.

#### 3.1.4. Tích hợp Ngân sách (`Budget`) và Độ an toàn đường đèo (`isMountainPass`)

- Nạp thêm `isMountainPass` và `bestMonths` vào `select` trong `planner-candidates.ts:39-45`.
- Nếu người dùng có `budgetCap` (hiện đã có trong `tripInfo`), tính chi phí cận biên của từng điểm (vé tham quan `parseTicketPriceVnd(c.ticketPrice)` + chi phí xăng đi vòng `Δkm × litersPer100Km × fuelPrice`) và đưa hạng phạt vượt ngân sách vào $J(\mathcal{I})$ + toán tử `SubstituteReplace` (ưu tiên thay điểm vé đắt hoặc vòng xa bằng điểm miễn phí/gần hơn), đồng thời bổ sung nhóm kiểm tra `BUDGET` (hoặc tùy chọn khi `budgetCap !== null`) có trạng thái 3 trị `PASS / VIOLATION / INSUFFICIENT_DATA` (khi có mục thiếu giá `isIncomplete = true` → `INSUFFICIENT_DATA`, nhất quán hoàn toàn với triết lý hiện tại!).

---

### Trụ cột 2 (Đóng góp thực nghiệm — Áp dụng TravelPlanner `arXiv:2402.01622`): Xây dựng Benchmark *HaGiang-TravelBench* & Thực Nghiệm Đối Chứng (Ablation Study)

Đây là **vũ khí thuyết phục hội đồng mạnh nhất**, giải quyết trực diện lỗi #4 trong `review-bao-cao.md` (RQ1/RQ2 chưa có số liệu thực nghiệm) và chứng minh bằng con số đóng góp của bạn.

#### 3.2.1. Thiết kế tập kịch bản chuẩn hóa *HaGiang-TravelBench* (30–45 kịch bản)

Thiết kế 1 tệp fixture chuẩn hóa (ví dụ `apps/web/src/modules/trip-planner/__fixtures__/hagiang-travelbench.ts`) phân tầng 3 mức độ khó theo đúng cấu trúc TravelPlanner:

| Mức độ | Số kịch bản | Đặc trưng ràng buộc kiểm thử |
|---|---:|---|
| **Easy (10–15 ca)** | 10–15 | 2–3 ngày, xuất phát TP Hà Giang, ít ràng buộc (1–2 sở thích, không có điểm bắt buộc phức tạp). |
| **Medium (10–15 ca)** | 10–15 | 4–5 ngày, xuất phát Hà Nội (xe khách / tự lái), có điểm bắt buộc, có yêu cầu nghỉ đêm tại Đồng Văn/Mèo Vạc, đoàn đông ≥ 6 người, hoặc nhịp nhẹ gia đình. |
| **Hard (10–15 ca)** | 10–15 | Đa ràng buộc xung đột: chứa **Chợ phiên Chủ nhật** (khung giờ hẹp 06:00–12:00), săn mây `05:00` (`dayWindows`), **ngân sách trần chặt**, **dự báo mưa bão vào 1 ngày cụ thể**, tuyến qua đèo `isMountainPass` dễ dính hoàng hôn, xuất phát từ xa (Đà Nẵng/TP.HCM). |

#### 3.2.2. Định nghĩa 2 tầng ràng buộc đo tự động (ánh xạ 1-1 từ TravelPlanner `2402.01622`)

| Nhóm ràng buộc (TravelPlanner) | Ánh xạ cụ thể sang *HaGiang-TravelBench* (kiểm chứng tự động bằng code) |
|---|---|
| **Commonsense 1 — Within Sandbox** | 100% ID điểm dừng thuộc danh mục công khai hợp lệ (`VISIBLE`, không bịa điểm). |
| **Commonsense 2 — Complete Information** | Đủ số ngày `1..N`, có giờ đến/rời, chặng đi/về rõ ràng, không ngày trống vô lý. |
| **Commonsense 3 — Reasonable Route (No Backtracking)** | Không có góc rẽ ngược > 120° với quãng lùi > 5 km; tỷ lệ đường dư so với 2-opt chuẩn ≤ 1.10. |
| **Commonsense 4 — Diverse Attractions** | Không lặp điểm tham quan trong cả chuyến; hạn chế 2 điểm trùng category trong bán kính 15 phút cùng ngày. |
| **Commonsense 5 — Opening Hours & Time Windows** | Mọi điểm dừng nằm gọn trong khung `OpeningInterval` đúng thứ dương lịch (kể cả Chợ phiên Chủ nhật). |
| **Commonsense 6 — Minimum Duration & Rest Safety** | Mọi điểm ≥ `minimumDurationMinutes`; tuân thủ `driveWithRest` (90'/120') và không đi qua `isMountainPass` sau hoàng hôn. |
| **Commonsense 7 — Travel Time Consistency** | Khoảng cách giữa các lượt ≥ `cappedDurationSeconds` thực tế từ ma trận định tuyến. |
| **Commonsense 8 — Overnight Town Proximity** | Đêm $1 \dots K-1$ kết thúc trong bán kính ≤ 20 phút quanh thị trấn nghỉ đêm. |
| **Hard 1 — Mandatory Destinations** | Chứa đủ 100% `requiredDestinationIds`, không chứa `excludedDestinationIds`. |
| **Hard 2 — Overnight Area Constraint** | Tối ngày $d$ kết thúc đúng khu vực người dùng yêu cầu (≤ 15 km). |
| **Hard 3 — Transport & Origin Round-Trip** | Đúng phương tiện, xuất phát & trở về hợp lệ theo đồng hồ chuyến đi. |
| **Hard 4 — Budget Cap** | Tổng chi phí ước tính ≤ `budgetCap` (khi người dùng nêu ngân sách). |
| **Hard 5 — Day Rhythm / Weather Safety** | Tôn trọng `dayWindows` (`05:00–21:00`) / nhịp `RELAXED` và không xếp điểm ngoài trời vào khung mưa lớn nếu có ngày khô thay thế. |

#### 3.2.3. Kịch bản Ablation Study (4 cấu hình đối chứng)

Viết một script CLI tái lập được (`apps/web/scripts/eval-itinerary-benchmark.ts`, lưu kết quả JSON/Markdown vào `docs/analysis/benchmark-results/`), chạy cùng 30–45 kịch bản trên **4 cấu hình** (dùng chung ma trận `destination_travel_time` thật để đảm bảo công bằng, không bị giới hạn quota mạng khi chạy lặp):

| Cấu hình thí nghiệm | Mô tả | Ý nghĩa chứng minh trước hội đồng |
|---|---|---|
| **M0 — Pure LLM (Sole-Planning)** | Đưa đầy đủ JSON danh mục điểm (gồm tọa độ, giờ mở cửa, thời lượng, giá vé) + yêu cầu vào LLM (ví dụ `gpt-6` / `gpt-4o`), yêu cầu tự xuất lịch có giờ chi tiết. | Tái hiện kết quả của TravelPlanner (`2402.01622`) trên bài toán Hà Giang: chứng minh **chỉ gọi API LLM sẽ thất bại nặng** ở ràng buộc thời gian, đi vòng ngược, quá giờ lái xe. |
| **M1 — LLM + Validator Retry (LLM-Modulo cơ bản)** | LLM sinh lịch → chạy `validatePlannerDays` → gửi danh sách lỗi về cho LLM tự sửa (tối đa 3 vòng). | Chứng minh việc chỉ thêm "Validator nhắc lỗi cho LLM sửa" (giống LLM-Modulo cơ bản) cải thiện được một phần nhưng tốn token, độ trễ cao (nhiều vòng gọi LLM) và vẫn dễ tắc ở ca Hard. |
| **M2 — Hybrid V1 (Pipeline hiện tại của KLTN)** | LLM chọn điểm → `orderRoundTrip` (2-opt/Or-opt) → `balanceJourneyDays` (DP 1D) → `repairOvertimeItinerary` → `optimizeScheduleForWeather`. | Đo định lượng giá trị của **những gì bạn đã làm** so với M0 và M1. |
| **M3 — Hybrid V2 (Đề xuất mới: Two-Stage Bitmask DP + Multi-Day Local Search + Substitutes)** | LLM xuất tập điểm + trọng số ý định → Stage 1 Bitmask DP (Time Windows + `isMountainPass` + `bestVisitTime`) → Stage 2 Multi-Day Local Search (Relocate, Swap, Substitute, Budget) → Validator xác minh cuối. | Chứng minh bước nhảy vọt về **Final Pass Rate**, giảm **Backtracking Ratio**, giải quyết các ca **Hard** (Chợ phiên Chủ nhật, ngân sách chặt, mưa, đèo tối) với **độ trễ solver < 100 ms** và **chỉ 1 lần gọi LLM**! |

**Bảng kết quả mẫu cần đưa vào Chương 5 báo cáo (Thí nghiệm RQ2):**

| Mô hình | Delivery Rate | Commonsense (Micro / Macro) | Hard Constraint (Micro / Macro) | **Final Pass Rate** | Tỉ lệ vòng ngược (Detour) | Số vòng LLM TB | Độ trễ Solver (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| M0: Pure LLM | ...% | ...% / ...% | ...% / ...% | **...%** | ...% | 1.0 | 0 ms |
| M1: LLM + Validator Retry | ...% | ...% / ...% | ...% / ...% | **...%** | ...% | ~2.5 | ~5 ms |
| M2: KLTN Hybrid V1 (hiện tại) | ...% | ...% / ...% | ...% / ...% | **...%** | ...% | 1.0 | ~15 ms |
| M3: KLTN Hybrid V2 (DP + LS) | ...% | ...% / ...% | ...% / ...% | **...%** | ...% | 1.0 | ~50 ms |

*(Lưu ý khoa học: Không bao giờ bịa số — chạy script thật trên toàn bộ tập kịch bản và lưu log JSON làm phụ lục đối chiếu!)*

---

### Trụ cột 3 (Định vị kiến trúc & Chiến lược bảo vệ trước hội đồng)

Ngay cả khi thuật toán đã mạnh, cách bạn **vẽ sơ đồ kiến trúc và trình bày vai trò của các API** quyết định 50% ấn tượng của hội đồng.

#### 3.3.1. Vẽ lại sơ đồ kiến trúc tách bạch "Lõi Đóng Góp của Tác Giả" vs. "Tầng Dịch Vụ Ngoài"

```mermaid
flowchart LR
    U["Du khách (Ngôn ngữ tự nhiên / Form)"] --> L1

    subgraph EXT["Tầng Dịch Vụ Ngoài (Chỉ làm cảm biến dữ liệu & giao tiếp ngôn ngữ)"]
        LLM["OpenAI API (Hiểu ý định & Diễn đạt)"]
        MAP["Stadia / Google Routes (Dữ liệu khoảng cách thô)"]
        WX["Open-Meteo (Dự báo thời tiết thô)"]
    end

    subgraph CORE["LÕI ĐÓNG GÓP CỦA ĐỀ TÀI (100% Mã Tất Định & Thuật Toán Tự Xây Dựng)"]
        L1["1. Semantic Parser & Grounding\n(Schema Zod, Policy Guards, RAG Hybrid pgvector+FTS)"]
        L2["2. Domain Geography Calibrator\n(Winding Factor hiệu chỉnh + Trần tốc độ 40/50 km/h + Cache DB)"]
        L3["3. Two-Stage Hybrid Optimizer (TOPTW)\n• Stage 1: Single-Day Bitmask DP (Time Windows, đèo, giờ đẹp)\n• Stage 2: Multi-Day Local Search (Relocate, Swap, Substitute, Budget)"]
        L4["4. Deterministic Constraint Validator (Logic 3 trị)\n(OpeningHours · MinDuration · TravelTime · Conflict · Budget)"]
    end

    L1 <--> LLM
    L2 <--> MAP
    L3 <--> WX
    L1 --> L2 --> L3 --> L4
    L4 -- "PASS / Advisory" --> OUT["Hành trình khả thi & Lưu Idempotent ACID"]
    L4 -- "VIOLATION (Structured Critic)" --> L3
```

#### 3.3.2. Cách trả lời trực diện khi hội đồng hỏi: *"Hệ thống gọi OpenAI và Google/Stadia Maps hết rồi, đóng góp của em nằm ở đâu?"*

Cấu trúc trả lời 3 ý ngắn gọn, bám chặt dẫn chứng khoa học:

1. **Dẫn chứng nghiên cứu gốc:** *"Thưa thầy/cô, theo benchmark **TravelPlanner (ICML 2024)** và nghiên cứu của **Google Research (06/2025)**, nếu chỉ lắp LLM với API bản đồ/tìm kiếm thì tỷ lệ sinh được hành trình khả thi đồng thời thỏa mãn mọi ràng buộc thực tế chỉ đạt dưới 5% (0.6%–4.4% với GPT-4). Lý do là LLM không giải được bài toán tối ưu tổ hợp có khung giờ, còn API bản đồ trên đường đèo Hà Giang lại ước tính vận tốc 76–91 km/h, hoàn toàn phi thực tế."*
2. **Nêu đúng 3 đóng góp kỹ thuật tự xây dựng:**
   - **Đóng góp 1 (Mô hình hóa miền đường núi Hà Giang):** Tự xây dựng lớp hiệu chỉnh hệ số quanh co (`calibrateWindingFactor`), trần vận tốc địa hình (`40/50 km/h`), chính sách nghỉ mệt tích lũy (`driveWithRest`), đệm cảnh quan, và ràng buộc an toàn đèo tối (`isMountainPass` + `SunCalc`).
   - **Đóng góp 2 (Bộ tối ưu tổ hợp lai 2 tầng — Two-Stage DP + Local Search):** Lấy cảm hứng từ Google Research (2025), tách hoàn toàn vai trò định tính của LLM khỏi bài toán tối ưu định lượng (TOPTW): dùng **Bitmask DP** cho tối ưu khung giờ từng ngày và **Multi-Day Local Search có Substitute Pool** cho phân bổ nhiều ngày/thời tiết/ngân sách, kèm **Constraint Validator 3 trị** độc lập đảm bảo không bao giờ tự cho `PASS` khi thiếu dữ liệu.
   - **Đóng góp 3 (Khung đánh giá thực nghiệm *HaGiang-TravelBench*):** Xây dựng bộ benchmark theo phương pháp luận TravelPlanner và thực nghiệm đối chứng (Ablation Study) giữa Pure LLM, LLM+Validator Retry, Hybrid V1 và Hybrid V2 — chứng minh bằng số liệu cụ thể mức tăng Final Pass Rate và mức giảm đường đi vòng ngược.
3. **Thừa nhận giới hạn một cách khoa học:** Nói rõ quy mô dữ liệu hiện tại (~22–30 điểm được kiểm chứng nguồn OSM/báo chính thống), chưa có dữ liệu kẹt xe/sạt lở thời gian thực, và coi việc mở rộng sang quy mô lớn hơn (kết hợp PostGIS spatial indexing & thuật toán metaheuristic ALNS/Simulated Annealing) là hướng phát triển.

---

## 4. Lộ Trình Thực Thi Đề Xuất (Chọn Theo Quỹ Thời Gian Trước Bảo Vệ)

| Gói nâng cấp | Thời gian ước tính | Phạm vi code cần làm | Tác động lên điểm bảo vệ |
|---|---:|---|---|
| **Gói A — Tối thiểu bắt buộc (Phải làm ngay)** | 2–3 ngày | (1) Nạp `isMountainPass`, `bestMonths` vào `PlannerCandidate` và đưa vào penalty/scoring; (2) Xây bộ **HaGiang-TravelBench (30 kịch bản)** + script `eval-itinerary-benchmark.ts` chạy đối chứng **M0 (Pure LLM) vs. M1 (LLM+Validator) vs. M2 (Hybrid V1 hiện tại)**; (3) Cập nhật Chương 3/4/5 báo cáo theo mô hình toán học + bảng số liệu thật. | **Rất cao** — Khóa chết lỗi #4 (RQ2 không có thực nghiệm) và chứng minh bằng số liệu rằng hệ thống hiện tại đã vượt xa Pure LLM. |
| **Gói B — Nâng cấp lõi thuật toán (Khuyến nghị mạnh nếu còn ≥ 1 tuần)** | 4–6 ngày | Làm Gói A + xây mới `hybrid-optimizer.ts`: **Stage 1 Single-Day Bitmask DP** (tôn trọng `openingDays` / Chợ phiên Chủ nhật / `bestVisitTime` / `isMountainPass`) + **Stage 2 Multi-Day Local Search** (`Relocate`, `Swap`, `SubstituteReplace`, tích hợp `budgetCap`) → chạy thêm **M3 (Hybrid V2)** trong bảng Ablation Study. | **Xuất sắc** — Áp dụng trọn vẹn cả 2 bài báo (Google Research 2025 + TravelPlanner 2024), biến luồng lập lịch thành điểm nhấn học thuật thực sự của khóa luận. |
| **Gói C — Hoàn thiện hạ tầng không gian (Tùy chọn nếu còn > 2 tuần)** | 2–3 ngày | Thêm cột `location geography(Point, 4326)` + GIST index bằng Prisma migration để dùng **PostGIS** thật cho truy vấn lân cận `ST_DWithin` (tìm substitute / quán ăn / thị trấn ngủ), đồng thời đóng luôn lỗi #9 của báo cáo. | **Cộng điểm kỹ thuật** — Khớp 100% các công nghệ nền đã nêu trong đề cương. |

---

## 5. Tài Liệu & Nguồn Kiểm Chứng Đã Dùng

### Nguồn nghiên cứu gốc (Primary Academic & Engineering Sources)
1. Alex Zhai & Pranjal Awasthi (2025), *"Optimizing LLM-based trip planning"*, Google Research Blog (06/06/2025): https://research.google/blog/optimizing-llm-based-trip-planning/
2. Jian Xie, Kai Zhang, Jiangjie Chen, Tinghui Zhu, Renze Lou, Yuandong Tian, Yanghua Xiao, Yu Su (2024), *"TravelPlanner: A Benchmark for Real-World Planning with Language Agents"*, ICML 2024 Spotlight, `arXiv:2402.01622`: https://arxiv.org/html/2402.01622v4
3. Subbarao Kambhampati et al. (2024), *"LLMs Can't Plan, But Can Help Planning in LLM-Modulo Frameworks"*, `arXiv:2402.01817`, và Atharva Gundawar et al. (2024), *"Robust Planning with LLM-Modulo Framework: Case Study in Travel Planning"*, `arXiv:2405.20625`.
4. Yilun Hao, Yongchao Chen, Yang Zhang, Chuchu Fan (2024), *"Large Language Models Can Solve Real-World Planning Rigorously with Formal Verification Tools"*, `arXiv:2404.11891`.

### Nguồn mã nguồn và tài liệu nội bộ đã đối chiếu trực tiếp
- `apps/web/src/modules/trip-planner/planner-route.ts` (2-opt/Or-opt, `arrangeTripRoute`, `stopValue`, `diversityAdjustedStopValue`)
- `apps/web/src/modules/trip-planner/planner-order.ts` (`pickPlannerStops`, `orderPlannerCandidates`, `untangleRoundTrip`)
- `apps/web/src/modules/trip-planner/planner-day-balance.ts` (`balancePlannerDays` DP)
- `apps/web/src/modules/trip-planner/planner-engine.ts` (`schedulePlannerDays`, `dayWindow`, `scenicBufferMinutes`, `takesLunchAfter`)
- `apps/web/src/modules/trip-planner/planner-geography.ts` (`calibrateWindingFactor`, `cappedDurationSeconds`, `MAX_AVERAGE_KMH`)
- `apps/web/src/modules/trip-planner/planner-validator.ts` (`validatePlannerDays`)
- `apps/web/src/modules/trip-planner/planner-weather-preference.ts` (`optimizeScheduleForWeather`)
- `apps/web/src/modules/trip-planner/planner-candidates.ts` (`MAX_CANDIDATES`, `FEATURED_NAMES`, `interestScore`)
- `apps/web/src/modules/trip-planner/destination-travel-cache.ts` (`loadDestinationTravelTimeLookup`)
- `apps/web/src/modules/trip-origin/journey-planner.ts` (`planJourney`, `balanceJourneyDays` DP, `townCost`, `planJourneyFittingStops`)
- `apps/web/src/modules/trip-origin/rest-policy.ts` (`driveWithRest`, `afterVisitDriving`)
- `apps/web/src/modules/trip-validation/trip-validation.ts` (`validateItinerary`, `validateInTripContext`)
- `apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts` (`repairOvertimeItinerary`, `listDestinations`, `getDestinationInfo`, `proposeItinerary`)
- `apps/web/src/modules/tripsage-chat/tripsage-cost.ts` (`SERVER_COST_RATES`, `costPartSchema`)
- `apps/web/src/modules/tripsage-chat/tripsage-overnight.ts` (`isStopNearOvernightArea`, `OVERNIGHT_ROAD_RADIUS_KM`)
- `packages/db/prisma/schema/destination.prisma` (`bestMonths`, `isMountainPass`, `DestinationTravelTime`)
- `docs/analysis/17-itinerary-planning-redesign.md`, `docs/analysis/review-bao-cao.md`, `docs/analysis/review-tong-hop.md`
