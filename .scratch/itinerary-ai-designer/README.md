# AI thiết kế chuyến đi, server kiểm tra — lịch hợp với từng đoàn khách

> **2026-11-30 (ADR-62):** logic lập lịch của ticket 06–10, 13, 14 đã được gỡ; lập lịch quay về ADR-55 (server sắp tuyến, chia ngày, lấp điểm). Các ticket còn lại (giao diện, tab Tư vấn, chi phí, nhà xe, dữ liệu) được giữ.

Spec: `docs/specs/itinerary-ai-designer-spec.md`. Quyết định: ADR-59, ADR-60, ADR-61 trong `docs/decisions.md`. Phân tích: `docs/analysis/19-itinerary-benchmark-chatgpt-gemini.md`. Thiết kế giao diện: canvas https://claude.ai/artifact/9DZwX4odKM3ziujhhfzpFm. Nhánh: `feat/itinerary-ai-designer`.

Ticket 01 chạy trước để có số liệu hiện trạng. Các ticket không phụ thuộc nhau có thể làm song song nếu không đụng cùng file.

| # | Ticket | Bước spec | Blocked by | Quyết định | Trạng thái |
|---|---|---|---|---|---|
| 01 | [Bộ kiểm thử theo nhân vật, đo hiện trạng](issues/01-persona-harness-baseline.md) | 0 | — | Q21, Q22 | done |
| 02 | [Hồ sơ đoàn trong tripInfo](issues/02-party-profile.md) | 1 | 01 | Q1 | done |
| 03 | [Chi phí đúng: số đêm, số phòng, suất ăn trẻ](issues/03-cost-nights-rooms.md) | 1 | 02 | Q4, Q18, Q29 | done |
| 04 | [Không hỏi lại điều đã biết](issues/04-no-reask.md) | 1 | 02 | Q17 | done |
| 05 | [Lịch cần cập nhật khi khách đổi ý](issues/05-stale-itinerary.md) | 1 | 02 | Q26 | done |
| 06 | [Lằn ranh: bữa trưa, trời tối, giờ lái, MOBILITY](issues/06-guards-meal-daylight-drive.md) | 2 | 02 | Q8, Q28 | reverted (ADR-62) |
| 07 | [Lằn ranh: khớp xe khách, chỗ ngủ, đi ngược đường](issues/07-guards-access-overnight-backtrack.md) | 2 | 02 | Q8, Q27 | reverted (ADR-62) |
| 08 | [Vòng AI tự sửa tối đa 2 lần](issues/08-repair-loop.md) | 2 | 06, 07 | Q8, Q9 | reverted (ADR-62) |
| 09 | [Bản thiết kế ngày: AI thiết kế, server thôi tự sắp](issues/09-day-design-contract.md) | 3 | 08 | Q5, Q7, Q11, Q25 | reverted (ADR-62) |
| 10 | [Ngày đi và ngày về có lịch](issues/10-travel-days.md) | 3 | 09 | Q6 | reverted (ADR-62) |
| 11 | [Gợi ý mềm lưu được cùng chuyến](issues/11-soft-blocks-save.md) | 3 | 09 | Q10 | done |
| 12 | [Dữ liệu điểm: ưu tiên, nhãn, khung giờ đẹp](issues/12-destination-tags-migration.md) | 4 | 01 | Q13 | done (chờ người dùng duyệt dữ liệu) |
| 13 | [Mong muốn đặc biệt có khối đáp ứng](issues/13-desired-experiences.md) | 4 | 09, 12 | Q16 | reverted (ADR-62) |
| 14 | [Nhịp theo hồ sơ và khung trả lời mới](issues/14-pace-and-reply-frame.md) | 5 | 09 | Q12, Q14, Q15, Q31–Q33 | reverted (ADR-62) |
| 15 | [Tab Tư vấn](issues/15-advice-tab.md) | 5 | 13, 14 | Q30, Q35–Q40 | done (chờ người dùng duyệt tài liệu RAG) |
| 16 | [Giao diện panel lịch trình mới](issues/16-panel-ui.md) | 6 | 05, 09, 11 | Q20, Q41 | done (chưa kiểm trên trình duyệt) |
| 17 | [Thẻ chi phí đổi hạng](issues/17-cost-card-tiers.md) | 6 | 03 | Q34 | done |
| 18 | [Danh bạ dịch vụ do admin duyệt](issues/18-service-directory.md) | 7 | 01 | Q42, Q45, Q50 | done (chờ người dùng nhập danh bạ) |
| 19 | [Thẻ chặng xe khách có nhà xe gợi ý](issues/19-access-leg-operators.md) | 7 | 10, 18 | Q43, Q44, Q46–Q51 | done (chờ người dùng bật trường Places) |
| 20 | [Kiểm thử hồi quy và so sánh trước/sau](issues/20-regression-acceptance.md) | — | 01–19 | Q21 | dropped (ADR-62) |

Thứ tự gợi ý: 01 → 02 → (03, 04, 05, 06, 07, 12, 18 song song) → 08 → 09 → (10, 11, 13, 14, 17) → (15, 16, 19) → 20.

Việc của người dùng:
- Trước ticket 12: duyệt dữ liệu nhãn và ưu tiên do AI đề xuất cho từng điểm.
- Trước ticket 18: nhập danh bạ, khoảng 10–15 dịch vụ.
- Trước ticket 19: bật thêm các trường website, SĐT và link Maps cho khóa Google Places phía server, và chấp nhận chi phí gọi API cao hơn.

Bất biến mọi ticket phải giữ:
- Thiếu dữ liệu kiểm tra thì không được tính là `PASS`.
- Lưu chuyến theo `SUCCESS` / `FAILED` / `UNKNOWN` và idempotency.
- Quyền sở hữu kiểm ở server.
- Khóa API chỉ ở server.
- Ràng buộc nghỉ đêm khách nêu rõ (ADR-53) được giữ.

Mỗi ticket xong khi: typecheck, vitest liên quan và `git diff --check` sạch; ticket có migration thì kiểm trạng thái migration; ghi chú hoàn thành vào cuối file ticket.
