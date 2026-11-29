# 12: Dữ liệu điểm: ưu tiên, nhãn, khung giờ đẹp

**What to build:** Mỗi điểm đến có mức ưu tiên, nhãn trải nghiệm (săn mây, đi thuyền, leo dốc, nhiều bậc thang, chợ phiên, làng nghề, ngắm ven đường, đỗ xe sát đường…), mức vận động và khung giờ đẹp. Admin điền bằng công cụ AI soạn nội dung đã có rồi duyệt. Bỏ danh sách tên điểm "nổi bật" viết cứng trong code.

Spec: bước 4. ADR-59 §6, ADR-60 §3.

**Blocked by:** 01

**Status:** done (chờ người dùng duyệt dữ liệu)

- [x] Prisma migration cho `destination`: `priority SMALLINT`, `experienceTags TEXT[]`, `effortLevel`, `visitWindows`. Có giá trị mặc định an toàn (không có nhãn thì là thiếu dữ liệu, không coi là đạt).
- [ ] Form admin điểm đến có trường mới; luồng `editorial/propose` đề xuất giá trị từ `bestVisitTime`, `visitNotes`, mô tả; admin duyệt mới lưu.
- [x] Thay `FEATURED_NAMES` (`planner-candidates.ts:84`) bằng `priority`.
- [x] Phiên chợ theo thứ trong tuần dùng `OpeningDay` có sẵn; kiểm Chợ phiên Đồng Văn, Chợ phiên Mèo Vạc.
- [ ] Đề xuất dữ liệu cho 31 điểm công khai, chờ admin duyệt (người dùng làm). Script nhập idempotent: chạy DEV trước, PROD chạy riêng sau khi duyệt.
- [x] Kiểm trạng thái migration; test đọc và ghi trường mới.

## Ghi chú hoàn thành

- Nguyên nhân gốc: bảng `destination` không có mức ưu tiên, nhãn trải nghiệm, mức vận động hay khung giờ đẹp; điểm "nổi bật" là danh sách tên viết cứng (`FEATURED_NAMES`, "pa vi" khớp cả Pả Vi Thượng).
- Đã đổi:
  - Prisma: migration `20261129133950_destination_planning_data` (enum `DestinationEffortLevel`; cột `priority SMALLINT`, `experienceTags TEXT[]` mặc định rỗng, `effortLevel`, `visitWindows TEXT[]`). Rỗng/null là chưa biết, planner không coi là đạt. Prisma tự thêm 2 lệnh đổi tên khóa ngoại `assistant_planning_workspace_*`. Nguyên nhân không phải DB dev lệch tên: migration `20261027120000_assistant_planning_workspace` tự đặt tên `…_conversation_fkey` / `…_user_fkey`, còn `schema.prisma` dùng tên mặc định `…_conversationId_fkey` / `…_userId_fkey`, nên Prisma đổi tên cho khớp. Lệnh chỉ đổi tên ràng buộc, không đụng dữ liệu. PROD cũng chạy đúng migration tháng 10 nên dự kiến đang mang tên cũ và lệnh chạy đúng. Trước `prisma migrate deploy` lên PROD, chạy truy vấn chỉ đọc `SELECT conname FROM pg_constraint WHERE conrelid = 'assistant_planning_workspace'::regclass AND contype = 'f';`. Kết quả phải là `assistant_planning_workspace_conversation_fkey` và `assistant_planning_workspace_user_fkey`; nếu khác thì dừng lại xử lý tay trước khi deploy.
  - `destination/destination-planning-contract.ts` (mới): danh sách nhãn, khung giờ, mức vận động, nhãn tiếng Việt, schema strict.
  - Hồ sơ điểm (`content-profile-contract/service`), form V3 (`destination-v3-contract/service`, `destination-v3-form-model.ts`, `destination-form.tsx`, CSS): nhóm "Dữ liệu lập lịch" với select ưu tiên, select mức vận động, checkbox thật cho nhãn và khung giờ (cao 44px, token `--tv-*`).
  - `planner-candidates.ts`: nạp 4 trường vào `PlannerCandidate`; `isFeaturedDestination` dùng `priority` (1 = nổi bật). Điểm chưa duyệt (priority null) tạm dùng danh sách tên cũ, có comment `shortcut`, bỏ khi dữ liệu được duyệt.
  - `destination/destination-planning-proposal.ts` (mới) + `scripts/destination-planning-data.mts`: `--propose` (chỉ đọc) sinh đề xuất có bằng chứng từ tên, danh mục, thời điểm nên ghé, ghi chú; `--apply` chỉ ghi điểm có `approved: true`, idempotent, bắt buộc `--host=` khớp host của `DATABASE_URL` (thử `--host=ep-blue-art` trên DEV bị từ chối như mong muốn).
  - Đề xuất DEV: `docs/fixtures/destination-planning-proposal.json` (19 điểm công khai trên DEV, tất cả `approved: false`).
- Phiên chợ: `OpeningDay` có sẵn đủ dùng; DEV có Chợ phiên Đồng Văn và Chợ phiên Mèo Vạc `SUNDAY: OPEN`, các ngày khác `CLOSED`.
- Chưa làm (chọn hẹp): luồng AI `editorial/propose` chưa sinh các trường này; đề xuất đi qua script tất định ở trên, admin sửa trong form rồi lưu.
- Chờ người dùng:
  - Duyệt nhãn và ưu tiên: sửa `docs/fixtures/destination-planning-proposal.json` (hoặc trong form admin), đặt `approved: true`, rồi chạy `npx tsx scripts/destination-planning-data.mts --apply ../../docs/fixtures/destination-planning-proposal.json --host=purple-pond` trên DEV.
  - PROD (31 điểm): chủ dự án tự chạy `--propose` với `DATABASE_URL` của PROD (chỉ đọc), duyệt, rồi `--apply ... --host=blue-art`, sau khi `prisma migrate deploy` trên PROD. Mình không chạy gì trên PROD.
- Kiểm tra:
  - `prisma migrate dev` trên DEV (host `purple-pond`); `prisma migrate status`: 57 migration, "Database schema is up to date!".
  - `destination-planning.vitest.test.ts` (5): schema, profile cũ đọc ra là chưa biết, form chỉ gửi trường đổi, priority thay danh sách tên, đề xuất chỉ theo bằng chứng.
  - `vitest run src/modules/destination src/modules/content-profile src/modules/trip-planner src/app/admin src/modules/tripsage-chat src/modules/trip-save src/modules/trip-origin src/components/tripsage-chat`: 1552 đạt, 1 lỗi có sẵn (CSS cost card). `npm run test:destination`: 71 đạt. `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
  - Lưu ý môi trường: chạy vitest từ đường dẫn `d:` (chữ thường) làm vitest nạp hai bản và mọi `describe` lỗi "reading 'config'"; chạy từ `D:\KLTN\KLTN\apps\web` thì bình thường.
