# Spec: AI thiết kế chuyến đi, server kiểm tra — lịch hợp với từng đoàn khách

Trạng thái: **ĐÃ DUYỆT (2026-11-29), ĐÃ CODE bước 0–7 trên nhánh `feat/itinerary-ai-designer` (ticket 01–20, chưa merge)**. Quyết định ghi tại ADR-59, ADR-60, ADR-61 trong [decisions.md](../decisions.md). Còn chờ chủ dự án: duyệt nhãn điểm (ticket 12), nhập danh bạ (18), duyệt 2 tài liệu RAG nháp (15), bật trường Google Places (19), kiểm trên trình duyệt có đăng nhập và chấm LLM (20). Số liệu trước/sau: báo cáo 19 mục 9–10.
Phạm vi: luồng `tripsage-chat` trên `/assistant` (`/api/ai/chat`), lõi `trip-planner` dùng chung, bảng chi phí, panel lịch trình, dữ liệu điểm đến. Không đụng `assistant-agent-v2`.
Nền: [19-itinerary-benchmark-chatgpt-gemini.md](../analysis/19-itinerary-benchmark-chatgpt-gemini.md) (lỗi E1–E13 và nguyên nhân), [17-itinerary-planning-redesign.md](../analysis/17-itinerary-planning-redesign.md), [itinerary-route-time-redesign-spec.md](itinerary-route-time-redesign-spec.md) (ADR-55).
Ca tham chiếu: hội thoại `06a4bbcf-15df-4ed9-9708-f16cd8409a64` (gia đình 2 người lớn + bé 4 tuổi, 5 ngày tính cả di chuyển, xe khách + thuê ô tô, ~10 triệu).
Thiết kế giao diện: canvas https://claude.ai/artifact/9DZwX4odKM3ziujhhfzpFm (7 màn).
Quyết định nguồn: buổi hỏi–đáp Q0–Q51 ngày 2026-11-29, tóm tắt ở mục cuối.

## Problem Statement

So với ChatGPT và Gemini trên cùng một yêu cầu, KLTN có hạ tầng tốt hơn (định tuyến thật, kiểm tra tất định, bản đồ, chi phí có công thức) nhưng lịch kém hơn rõ rệt:

- Không biết trong đoàn có bé 4 tuổi: nhịp "đi dày", tự thêm khu hiking, ăn trưa lúc 16:05, ngày cuối lái đèo 3 giờ sau khi trời tối.
- Bỏ Lũng Cú, không có khung săn mây, không xếp chợ phiên dù trúng Chủ nhật.
- Khách đổi giờ xe và số phòng thì lịch không đổi, chi phí vẫn tính 2 đêm × 2 phòng, kiểm tra vẫn báo 5/5.
- Ngày đi và ngày về để trống. Kết quả lần nào cũng gần giống nhau.
- Trả lời 3 câu, không nói vì sao, không có phương án dự phòng, không có phần tư vấn theo nhu cầu như ChatGPT.

Nguyên nhân gốc (chi tiết trong báo cáo 19, mục 5):

1. `tripInfo` không có hồ sơ đoàn. Requirement gửi planner có `companions = null`, `mobilityConstraints = null`.
2. AI chỉ chọn danh sách ID. Server tự sắp thứ tự, chia ngày, tự lấp điểm bằng thuật toán cố định (ADR-55). Lời nhắc còn bảo AI "cách bạn chia ngày chỉ là gợi ý".
3. Đơn vị xếp lịch là "điểm trong danh mục × số phút". Ăn, nghỉ, dừng ngắm, săn mây, chợ, ngủ trưa không được tính là hoạt động nên ngày bị trống.
4. Validator chỉ soát giờ mở cửa và thời gian di chuyển. `MOBILITY` đạt vì thiếu dữ liệu.
5. Thay đổi không lan truyền: `planAccessLeg` chỉ tính lại chi phí.
6. Chi phí: xe khởi hành trước 04:00 bị coi là xe đêm nên trừ mất đêm tới nơi; số phòng cố định `ceil(người/2)`.

## Solution

- **AI là người thiết kế, server là người kiểm tra.** AI quyết cung đường, nơi ngủ từng đêm, nhịp và các khối trong ngày. Server tính giờ bằng đường thật, chỉ ra lỗi và trả về cho AI tự sửa (tối đa 2 vòng). Server không tự sắp lại thay AI.
- **Ngày là chuỗi khối thời gian**: tham quan, dừng ngắm, ăn, nghỉ, trải nghiệm, tự do. Khối ngoài danh mục là "gợi ý mềm", vẫn lưu được.
- **Hồ sơ đoàn** quyết định nhịp, ngưỡng lái xe, khung ăn trưa, giờ tới chỗ ngủ, hoạt động cần tránh, số phòng.
- **Lằn ranh đỏ** (không chặn lưu): lái đèo sau khi tối, thiếu bữa trưa, lái quá ngưỡng, lệch giờ xe khách, đêm không có chỗ ngủ, đi ngược đường.
- **Ngày đi và ngày về có lịch thật.** Khách đổi ý thì lịch phải được lập lại trong lượt đó.
- **Trả lời theo khung tư vấn** (học từ ChatGPT) cộng **tab Tư vấn** với các mục sinh theo ngữ cảnh và chỉ số đo được.
- **Dữ liệu điểm có ưu tiên, nhãn trải nghiệm, khung giờ đẹp.** Có danh bạ dịch vụ do admin duyệt.

## User Stories

### Hiểu khách
1. Là phụ huynh, khi tôi nói "có bé 4 tuổi", tôi muốn lịch tự đi thong thả, ăn trưa đúng giờ và không có hoạt động leo dốc.
2. Là khách chỉ nói "có bé" hoặc "có người già", tôi muốn hệ thống tạm hiểu theo hướng an toàn, nói rõ giả định và cho tôi sửa bằng một nút.
3. Là khách, khi tôi nói "1 phòng" hoặc "tiết kiệm, tối đa 10 triệu", tôi muốn bảng chi phí làm đúng theo đó.
4. Là khách, tôi không muốn bị hỏi lại điều mình đã nói.

### Lịch trình
5. Là khách, tôi muốn ngày đến và ngày về cũng có hoạt động phù hợp với giờ xe.
6. Là khách, tôi muốn mỗi mong muốn của mình (săn mây, chợ phiên, văn hóa…) có ít nhất một khối đáp ứng, hoặc được giải thích vì sao không xếp được.
7. Là khách, tôi muốn được ngủ nhiều đêm ở một chỗ khi đi cùng trẻ nhỏ, và luôn tới chỗ ngủ trước khi trời tối.
8. Là khách, tôi muốn đi một vòng không quay đầu ngược đường.
9. Là khách, khi một điểm nổi bật bị bỏ, tôi muốn được báo và đổi lại bằng một nút.
10. Là khách, khi tôi đổi giờ xe hoặc số người, tôi muốn lịch, chi phí và kiểm tra được cập nhật cùng lúc, hoặc thấy rõ "Lịch cần cập nhật".

### Tư vấn và trình bày
11. Là khách, tôi muốn biết vì sao lịch được xếp như vậy và phải làm gì nếu mưa hoặc bé mệt.
12. Là khách, tôi muốn có phần tư vấn theo đúng nhu cầu của mình (chỗ săn mây hợp gia đình, ăn gì cho bé, tiêu chí chọn phòng và thuê xe, đồ cần chuẩn bị).
13. Là khách, tôi muốn thấy lịch hợp với mình đến đâu bằng số liệu thật, không phải điểm tự chấm.
14. Là khách, tôi muốn đổi hạng chỗ ở, ăn uống, xe và thấy tổng tính lại ngay.
15. Là khách, tôi muốn có gợi ý nhà xe và dịch vụ kèm link, nhưng biết rõ cái nào đã duyệt, cái nào chưa kiểm chứng, và cách tránh lừa đảo.

## Implementation Decisions

Chia thành 8 bước. Mỗi bước độc lập, có test, xong mới sang bước sau.

### Bước 0 — Đo hiện trạng (làm trước)
- Bộ kiểm thử theo nhân vật: gia đình có trẻ dưới 6 tuổi; người già say xe; nhóm phượt xe máy; cặp đôi ngân sách thấp; đoàn 8 người; khách TP.HCM bay ra. Thêm ca `06a4bbcf…` làm fixture.
- Kiểm tất định: bữa trưa trong khung, tới chỗ ngủ trước khi tối, giờ lái mỗi ngày dưới ngưỡng, khớp giờ xe khách, điểm ưu tiên cao được giữ hoặc có giải thích, mỗi mong muốn có khối đáp ứng, không hỏi lại điều đã biết, số đêm và số phòng đúng.
- Có thêm phần chấm bằng LLM theo 7 tiêu chí của báo cáo 19 để theo dõi xu hướng, không dùng để chặn release.
- Theo mẫu `tripsage-*-regression.vitest.test.ts`. Ghi kết quả trước khi sửa vào báo cáo.

### Bước 1 — Đúng và khớp
| Việc | Chỗ sửa |
|---|---|
| `tripInfoSchema` thêm `party { adults, children[{age?}], seniors }`, `mobilityConstraints`, `roomPlan { rooms?, familyRoom? }`, `budget { capVnd?, style }` | `tripsage-chat-context.ts` |
| Trích tất định làm lưới an toàn: mở rộng `hasYoungChildSignal` trả về tuổi; nhận "1 phòng", "tiết kiệm", "tối đa X triệu". "bé" không rõ tuổi thì hiểu là trẻ dưới 6 và đánh dấu là giả định | `tripsage-relax-signals.ts` |
| Truyền `companions`, `mobilityConstraints` vào requirement | `tripsage-chat-tools.ts:1529` |
| Bỏ `ADVENTURE` khỏi sở thích mặc định | `tripsage-chat-context.ts:90` |
| Sửa `isDirectionOvernight`: chiều đi chỉ trừ đêm khi giờ tới nơi rơi vào sáng hôm sau của chuyến khởi hành buổi tối | `tripsage-cost.ts:195` |
| Số phòng theo `roomPlan`. Không nói thì trẻ dưới 6 tuổi ngủ chung. Ăn uống trẻ tính nửa suất, ghi rõ trong `basis` | `tripsage-cost.ts:325,339` |
| Ghế trẻ em, cọc xe, dự phòng: ghi trong `assumptions`, không cộng vào tổng. Vé thiếu giá vẫn có thể báo "trong ngân sách" | `tripsage-cost.ts` |
| Chặn hỏi lại: lọc câu hỏi và nút về trường đã ghi trong `tripInfo` hoặc lựa chọn chi phí. Thứ tự hỏi: ngày đi → hồ sơ đoàn → phương tiện | `tripsage-chat-service.ts` (lớp đối chiếu quick replies) |
| Mở rộng `changesItinerary` để xét giờ đi/về, chặng tiếp cận, hồ sơ, phòng. Lịch cũ thì phát cờ `stale` để panel hiện "Lịch cần cập nhật" và khóa Lưu | `tripsage-chat-context.ts:117`, panel |

### Bước 2 — Lằn ranh đỏ và vòng tự sửa
- Thêm check vào Validator (vẫn dùng `PASS` / `VIOLATION` / `INSUFFICIENT_DATA`):
  - `MEAL_WINDOW`
  - `DAYLIGHT`: tới chỗ ngủ sau giờ mặt trời lặn của chính ngày đó. Giờ lặn lấy từ dịch vụ thời tiết; không có thì dùng bảng theo mùa.
  - `DAILY_DRIVE`: tổng giờ lái và chặng đơn so với ngưỡng của hồ sơ.
  - `ACCESS_LEG_FIT`
  - `OVERNIGHT_FIT`
  - `BACKTRACK`: dựa trên thời gian đường thật từ `DestinationTravelTime`, không dùng đường chim bay.
- Sửa `MOBILITY`: hồ sơ có trẻ em hoặc người già mà điểm chưa có nhãn mức vận động thì `INSUFFICIENT_DATA` (`planner-validator.ts:53`).
- Lằn ranh đỏ **không chặn lưu**. Tool trả danh sách vi phạm cho AI sửa, tối đa 2 vòng mỗi lượt (giữ giới hạn `proposeItinerary` 2 lần). Còn vi phạm thì AI phải nói rõ với khách; khách chọn "Giữ, mình đã biết" thì ghi nhận.
- Bỏ nhánh "trưa muộn sau điểm cuối" (`tripsage-timeline.ts:215-226`, `:291-301`). Bữa trưa trở thành khối bắt buộc.

### Bước 3 — AI làm người thiết kế (thay một phần ADR-55)
- `proposeItinerary` nhận **bản thiết kế ngày**: thứ tự khối, nơi ngủ từng đêm (thị trấn hoặc bản, được ngủ nhiều đêm một chỗ), khối gợi ý mềm (ăn, nghỉ, dừng ngắm, săn mây, tự do) có `placeId` khi lấy từ Google Maps.
- Server **không** tự sắp lại hay tự lấp điểm (`fill`), chỉ tính giờ thật và chạy Validator. Giữ 2-opt như một **gợi ý** trả về cho AI khi phát hiện `BACKTRACK`.
- Ngày đi và ngày về nằm trong lịch: ngày 1 bắt đầu từ giờ xe tới cộng thời gian nhận xe; ngày cuối kết thúc trước giờ xe về trừ khoảng đệm. `planAccessLeg` suy ra hai mốc này.
- Đêm nghỉ được neo vào thị trấn có chỗ ở (kiểm bằng Google Places). Quãng ra vào chỗ nghỉ được tính vào giờ.
- Khối ngoài danh mục là gợi ý mềm: lưu cùng chuyến, không tính vào bước kiểm tra. Bỏ luật "lịch có địa điểm ngoài danh mục thì không lưu được".
- Không bỏ điểm ưu tiên cao rồi lấp bằng điểm ưu tiên thấp.
- Sửa lời nhắc ở `tripsage-chat-service.ts:82`: bỏ câu "máy chủ tự sắp… chỉ là gợi ý", thay bằng vai trò thiết kế và vòng sửa.

### Bước 4 — Dữ liệu điểm đến (migration)
- `destination` thêm:
  - `priority SMALLINT`, thay `FEATURED_NAMES` ở `planner-candidates.ts:84`.
  - `experienceTags TEXT[]` (`CLOUD_SUNRISE`, `BOAT`, `HIKE_STEEP`, `LONG_STAIRS`, `MARKET_DAY`, `CRAFT_WORKSHOP`, `VIEWPOINT_ROADSIDE`, `ROADSIDE_PARKING`…).
  - `effortLevel`.
  - `visitWindows` (`SUNRISE`, `MORNING`, `MIDDAY`, `AFTERNOON`, `SUNSET`), cấu trúc hóa từ `bestVisitTime`.
- Admin điền qua luồng editorial AI đã có rồi duyệt.
- Phiên chợ theo thứ trong tuần dùng `OpeningDay` có sẵn.
- `tripInfo.desiredExperiences` ánh xạ sang `experienceTags`. Mỗi mong muốn phải có khối đáp ứng hoặc lời giải thích.

### Bước 5 — Trả lời và tư vấn
- Nhịp theo hồ sơ, thay mặc định cố định `PACKED` (ADR-46).
- Chat khi có lịch mới gồm: đề xuất 1–2 câu, bảng ngày–đi đâu–ngủ, vì sao, phần không đưa vào, từng mong muốn, chi phí một dòng, phương án dự phòng (trỏ tới panel), một câu hỏi có tác động lớn nhất. Khi chỉ chỉnh nhỏ thì trả lời ngắn, chỉ nêu phần đã đổi. Không chép bảng giờ vào chat. Lời văn vẫn không chèn link.
- Tool trả `planningBrief`: điểm nhấn từng ngày, điểm đã bỏ kèm lý do, phương án B từng ngày, chỉ số tổng thể.
- Tab **Tư vấn** sinh mục theo ngữ cảnh:
  | Tín hiệu | Mục |
  |---|---|
  | Mỗi mong muốn khách nói | 1 mục riêng |
  | Có trẻ nhỏ hoặc người già | Chuẩn bị |
  | Có thuê xe | Đặt xe và chỗ ở |
  | Luôn có | Ăn uống |
  | Mùa lạnh hoặc mùa mưa | Lưu ý thời tiết |
  | Ngân sách sát trần | Mẹo tiết kiệm |
- Mỗi mục gồm: lựa chọn có xếp hạng, lý do hợp đoàn, điều nên tránh, mức chắc chắn.
- Nguồn: thông tin địa điểm lấy từ dữ liệu điểm hoặc tài liệu đã duyệt; lời khuyên chung gắn nhãn "Kiến thức chung". Bổ sung tài liệu RAG về ăn uống, an toàn cho trẻ em và người già, cảnh báo lừa đảo khi du lịch.
- Đánh giá tổng thể bằng chỉ số server tính: giờ lái dài nhất, số ngày tới chỗ ngủ trước khi tối, số lần đổi chỗ ngủ, số mong muốn đáp ứng, phần trăm ngân sách, khả năng săn mây theo lịch mùa và dự báo.
- Checklist chuẩn bị tick được, lưu cùng chuyến.
- Mô tả điểm trong lịch: 1 câu "vì sao hợp với đoàn"; phần mô tả dài thu vào "Xem thêm".
- Một lịch chính kèm một dòng phương án khác có nút bấm.

### Bước 6 — Giao diện
Theo canvas thiết kế. Dùng token `--tv-*`, Be Vietnam Pro và Lora; nút cao ít nhất 44px; không dùng màu làm tín hiệu duy nhất.
- Chip hồ sơ đoàn và dòng mong muốn ở đầu panel.
- Mỗi ngày: chủ đề, câu "vì sao", ba chỉ số (giờ lái, chặng dài nhất, giờ tới chỗ ngủ so với giờ tối), thanh ánh sáng trong ngày.
- Khối đã kiểm tra viền liền; gợi ý mềm viền đứt kèm nhãn chữ.
- Tab Tư vấn; ba trạng thái đầu panel (ổn, cần cập nhật, có lằn ranh đỏ khách chọn giữ).
- Thẻ chi phí có nút đổi hạng (`lodgingTier`, `mealTier`, `rentalTier`) và mục "Chưa cộng vào tổng".
- Nút "Mở Google Maps" dựng từ `placeId`.
- Bản điện thoại.

### Bước 7 — Nhà xe và danh bạ dịch vụ
- Bảng danh bạ do admin duyệt (migration): loại dịch vụ (nhà xe, thuê tự lái, thuê có tài xế, thuê xe máy, thuyền, limousine), khu vực, link, giờ chạy, loại xe, giá tham khảo, điểm đón, ngày cập nhật.
- Thẻ chặng xe khách:
  - Taxi ra điểm đón gần nhất, được cộng vào thời gian và chi phí.
  - 2–3 nhà xe hợp đoàn: danh bạ ưu tiên; Google Places bổ sung website, SĐT, Maps (thêm trường vào field mask, chi phí API cao hơn).
  - Giá và giờ chạy lấy từ web chỉ hiện dạng chữ, ghi "tham khảo, chưa kiểm chứng" kèm tên miền.
  - 3 dòng "Chọn xe an toàn".
- Link do giao diện dựng từ dữ liệu, AI không viết URL. Không đặt vé trong app.

### Bất biến giữ nguyên
- Thiếu dữ liệu kiểm tra thì không bao giờ là `PASS`.
- `SUCCESS` / `FAILED` / `UNKNOWN` và idempotency khi lưu.
- Ủy quyền và quyền sở hữu kiểm ở server.
- Khóa Stadia, OpenAI, Google chỉ ở server.
- Ràng buộc nghỉ đêm khách nêu rõ (ADR-53) được giữ.

## ADR cần ghi (duyệt trước khi code)

1. **ADR-59 — AI thiết kế, server kiểm tra.** Thay phần "server sở hữu thứ tự, chia ngày, lấp điểm" của ADR-55. Gồm: khối thời gian, lằn ranh đỏ không chặn lưu, vòng sửa 2 lần, gợi ý mềm vẫn lưu được.
2. **ADR-60 — Nhịp và chính sách theo hồ sơ đoàn.** Thay mặc định `PACKED` của ADR-46. Gồm: trường hồ sơ trong `tripInfo`, giả định an toàn khi thiếu tuổi, phòng và suất ăn của trẻ.
3. **ADR-61 — Link và danh bạ dịch vụ.** Danh bạ do admin duyệt, Google Places làm nguồn dự phòng, thông tin web chỉ để tham khảo, link do giao diện dựng, không đặt vé.

## Testing Decisions
- Hàm thuần có test đơn vị:
  - Chính sách theo hồ sơ.
  - Trích hồ sơ từ lời khách.
  - Các check mới của Validator.
  - Tính đêm và phòng: mốc xe 03:30, 21:00, 07:00; gia đình 2+1; đoàn 8 người.
  - Tính lịch cũ (`stale`).
  - Bộ sinh mục tư vấn.
- Bộ nhân vật ở bước 0 chạy lại sau mỗi bước. Ghi số liệu trước và sau.
- Test hồi quy theo ca `06a4bbcf…`:
  - Không còn ăn trưa sau 14:00.
  - Không lái sau khi tối.
  - Có Lũng Cú.
  - Có ít nhất 2 khung săn mây.
  - Ngày đến có hoạt động.
  - 4 đêm × 1 phòng.
  - Không hỏi lại "tự lái hay tài xế".
- Migration: `prisma migrate` trên DB dev; kiểm trạng thái migration; không dùng `db:push`.
- Mỗi bước: typecheck, test liên quan, `git diff --check`. Bước 6 có kiểm trên trình duyệt ở 1440px và 390px, sáng và tối.

## Out of Scope
- Đặt vé, đặt phòng, thanh toán trong app.
- Luồng `assistant-agent-v2` và trang `/trips/new` (quyết định riêng nếu cần đồng bộ).
- Chấm điểm chủ quan kiểu "8/10".
- Gợi ý tên cơ sở kinh doanh trong lời văn của AI.

## Rủi ro
- Bước 3 đổi kiến trúc lớn nhất: kết quả phụ thuộc chất lượng mô hình nhiều hơn. Bộ đo ở bước 0 và lằn ranh đỏ là lưới an toàn.
- Bước 4 và 7 cần admin nhập dữ liệu thì mới có hiệu quả.
- Google Places với website và SĐT tốn phí cao hơn; chỉ dùng cho mục dịch vụ.
- Danh bạ nhà xe có rủi ro lừa đảo: cần ngày cập nhật, nhãn nguồn và mục "Chọn xe an toàn".

## Tóm tắt quyết định đã chốt (2026-11-29)

| Nhóm | Quyết định |
|---|---|
| Phạm vi | Q0 làm tất cả · Q19 chỉ luồng `tripsage-chat` · Q22 thứ tự bước 0→7 · Q23 ADR và spec trước code · Q24 nhánh `feat/itinerary-ai-designer` |
| Hồ sơ | Q1 "bé" không rõ tuổi hiểu là trẻ nhỏ, có nút sửa; người già đánh dấu luôn · Q17 không hỏi lại · Q18 phòng, suất ăn trẻ, số đêm theo lịch thật |
| Vai trò | Q5 AI thiết kế, server kiểm tra · Q6 ngày đi/về có lịch · Q7 khối thời gian · Q25 server thôi tự lấp điểm |
| Kiểm tra | Q8 lằn ranh đỏ không chặn lưu · Q9 sửa tối đa 2 vòng · Q26 trạng thái lịch cần cập nhật · Q27 đi ngược đường theo đường thật · Q28 MOBILITY thiếu dữ liệu không đạt |
| Lịch | Q10 gợi ý mềm vẫn lưu được · Q11 ngủ ở thị trấn, nhiều đêm một chỗ · Q12 một lịch kèm một phương án · Q15 nhịp theo hồ sơ · Q16 mỗi mong muốn có khối |
| Dữ liệu | Q13 ưu tiên, nhãn, khung giờ đẹp |
| Chi phí | Q4 vé thiếu giá vẫn báo trong ngân sách · Q29 ghế trẻ em, cọc, dự phòng chỉ ghi lưu ý · Q34 nút đổi hạng |
| Trả lời | Q14 vì sao và phương án B · Q30 checklist · Q31 mô tả 1 câu · Q32 khung trả lời · Q33 chat tư vấn, panel chi tiết · Q35 tiêu chí đặt phòng và xe · Q36–Q40 mục tư vấn theo ngữ cảnh, chỉ số thật, tab Tư vấn |
| Giao diện | Q20 chip hồ sơ, gợi ý mềm khác kiểu, giờ lái và giờ tối · Q21 bộ đo theo nhân vật |
| Link, dịch vụ | Q41 link Maps · Q42 danh bạ admin duyệt · Q43 Google Places dự phòng · Q44 link web chỉ là nguồn tham khảo · Q45 link do giao diện dựng · Q46–Q51 nhà xe trong thẻ chặng, chọn xe an toàn, không đặt vé, làm ở bước 7 |
