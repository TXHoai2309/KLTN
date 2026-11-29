# TRIP-FORM-TO-ASSISTANT — Gửi biểu mẫu tạo chuyến sang Trợ lý AI để lập lịch

## Status

`implemented, verified-offline` (2026-11-30). Owner đã duyệt và quyết định ngừng thu thập "hạn chế đi lại" trên biểu mẫu ([ADR-59](../decisions.md)). **Chưa thử trên trình duyệt với tài khoản đăng nhập và AI thật.** Sơ đồ và báo cáo chưa sửa.

## Goal / User Story

Là người đi, tôi muốn chọn nhu cầu trên biểu mẫu rồi để Trợ lý AI lập lịch, để tôi hỏi và chỉnh tiếp ngay trong cùng một chỗ.

## Vấn đề

- Trang xem trước không cho hỏi hay chỉnh bằng AI.
- Bấm "Chỉnh nhu cầu" hoặc rời trang thì mất lịch đã tạo.

## Luồng

1. Chuyến đi của tôi → Tạo chuyến đi → điền biểu mẫu.
2. Bấm "Tạo lịch trình" → kiểm tra nhu cầu như hiện nay (kể cả bước rà soát giá trị do AI điền).
3. Chat bật: mở **cuộc trò chuyện mới** ở `/assistant`, tự gửi một tin nhắn ghép từ biểu mẫu, kèm dữ liệu có cấu trúc.
4. Từ đây dùng nguyên luồng chat: lập lịch, kiểm tra, chỉnh, xác nhận, lưu.
5. Chat tắt: dùng trang xem trước như hiện nay.

## Quy tắc nơi đi và ngày đi (giống chat: ADR-43, ADR-44)

| Trường hợp | Xử lý |
|---|---|
| Không nhập nơi đi | Lập bản nháp từ điểm tập kết Hà Nội, đánh dấu giả định |
| Không nhập ngày đi | Lấy thứ Bảy gần nhất sau hôm nay (giờ Việt Nam), đánh dấu giả định |
| Có nơi đi đã xác nhận | Dùng luôn, không hỏi lại |
| Có nơi đi nhưng chưa xác nhận | Như khi người dùng gõ nơi đi trong chat: nếu tìm ra đúng một nơi khớp tên thì chat có thể tự xác nhận (ADR-46), nếu không thì hỏi lại; chưa xác nhận thì không lập lịch |
| Có ngày đi | Dùng đúng ngày đó |
| Lưu khi nơi đi hoặc ngày đi còn là giả định | Không cho lưu đến khi xác nhận |

Số ngày và phương tiện vẫn bắt buộc trên biểu mẫu như hiện nay. Không thêm trường bắt buộc mới. Mục khác để trống thì dùng mặc định của chat (giờ đi 07:00, hạn về 18:00, sở thích thiên nhiên và khám phá, nhịp dày, 2 người) và được hiển thị là mặc định.

## Dữ liệu gửi sang chat

- **Tin nhắn:** ghép theo mẫu cố định, không gọi AI để viết, tối đa 1000 ký tự, chỉ nêu những mục người dùng đã chọn.
- **Dữ liệu có cấu trúc:** `tripInfo` (phương tiện, số ngày, ngày đi, sở thích, nhịp đi, số người) và `journey` (nơi đi, giờ đi, hạn về). Chat đã nhận hai trường này trong mỗi yêu cầu.
- Truyền trong bộ nhớ của tab, dùng một lần (cùng kiểu `planning-auth-handoff.ts`). Không đưa lên URL, không ghi log.

## Hạn chế đi lại (quyết định của owner)

Biểu mẫu `/trips/new` không thu thập mục này nữa, vì hệ thống không có dữ liệu điểm đến để kiểm tra.

- Bỏ mục trên bảng cá nhân hóa (gồm cả "Ghi chú khác"), hộp xác nhận và màn rà soát.
- AI không điền mục này từ mô tả bằng lời; nếu người dùng có nhắc, biểu mẫu báo là hệ thống chưa kiểm tra được.
- Bản nháp lưu trước đây bị bỏ giá trị này khi mở lại.
- Giữ nguyên cấu trúc dữ liệu, bộ kiểm tra và phần hiển thị để chuyến đã lưu vẫn đọc được.

## Tiêu chí nghiệm thu

Đánh dấu `[x]` là đã có test tự động. Mục còn lại cần thử trên trình duyệt.

- [ ] Given biểu mẫu hợp lệ và chat bật, when bấm "Tạo lịch trình", then một cuộc trò chuyện mới mở ra và yêu cầu được gửi đúng một lần. (Test: bàn giao chỉ lấy được một lần.)
- [ ] Given tab đang nhớ cuộc trò chuyện cũ, when gửi từ biểu mẫu, then không mở lại cuộc cũ.
- [ ] Given đã gửi, when tải lại trang hoặc bấm Back, then không có cuộc trò chuyện hay tin nhắn trùng.
- [x] Dữ liệu gửi đi giữ đúng số ngày, phương tiện, ngày đi, nơi đi và không tự điền mục để trống.
- [ ] Given thiếu nơi đi hoặc ngày đi, then áp dụng đúng bảng quy tắc. (Dùng nguyên luồng chat, chưa thử từ biểu mẫu.)
- [x] Lượt đầu từ biểu mẫu được gửi trả và lưu thông tin chuyến; lượt chat thường không đổi.
- [x] Nơi đi do người dùng tìm không được lưu tọa độ vào hội thoại (ADR-43 §6).
- [ ] Given gửi thất bại hoặc bị ngắt, then gửi lại được và nội dung biểu mẫu còn khi quay lại `/trips/new`.
- [ ] Given kết quả lưu `UNKNOWN`, then giữ đúng hợp đồng thử lại. (Không đổi code lưu.)
- [ ] Given chat tắt, then trang xem trước chạy như trước.
- [x] Hạn chế đi lại không đi vào yêu cầu từ AI điền hoặc bản nháp cũ.

## Giới hạn đã biết

- **Nơi đi do người dùng tìm không còn sau khi tải lại trang.** Hội thoại chỉ lưu điểm tập kết cố định (ADR-43 §6), giống luồng chat hiện tại. Sau khi tải lại, chỉnh lịch có thể quay về giả định Hà Nội và cần xác nhận lại nơi đi. Đổi điều này là đổi quy tắc quyền riêng tư, cần quyết định riêng.
- Chat chỉ giữ số người, không giữ loại bạn đồng hành. Chưa kiểm chat có chỉnh thời lượng tham quan theo cỡ đoàn như biểu mẫu không.
- Chưa kiểm luồng chat có đủ mọi bước tối ưu mà báo cáo nêu cho luồng biểu mẫu (2-opt, cân bằng ngày, thời tiết).
- Lỗi từng thấy ở local (`Maximum update depth exceeded`, không lưu được câu trả lời) chưa được sửa hay tái hiện. Luồng mới phụ thuộc vào chat nên cần thử trước khi demo.
- Người dùng tự nhắc hạn chế đi lại trong chat: ngoài phạm vi story này.

- Nếu lượt đầu bị lỗi giữa chừng sau khi đã có một phần câu trả lời, rồi người dùng gửi tin **mới** (không phải gửi lại), dữ liệu form có thể không được lưu vào hội thoại. Tải lại trang trước khi có lượt nào lưu được cũng mất dữ liệu có cấu trúc.
- Bản nháp biểu mẫu được giữ tối đa 12 giờ, kể cả sau khi đã lưu chuyến trong chat.

## Ngoài phạm vi

- Chuyển một lịch đã tạo sẵn từ trang xem trước sang chat.
- Chat nằm trong trang xem lịch.
- Thêm trường mới vào biểu mẫu.
- Đổi quy tắc lưu hoặc quy tắc của Constraint Validator.
- Xóa trang xem trước cũ.

## Sơ đồ và báo cáo cần sửa (làm cùng story)

| Nơi | Sửa |
|---|---|
| Swimlane P02-A | Thêm lối vào "Điền biểu mẫu (MB03), bấm Tạo lịch trình" nối vào "Kiểm tra yêu cầu gửi đến"; kiểm tra biểu mẫu trước khi gửi; hộp "Nhắn tin" đổi mã sang MB02 hoặc bỏ mã. Chọn phương án A thì thêm nhánh hạn chế đi lại |
| DFD1, DFD2 3.0 và 4.0 | Thêm dữ liệu từ 4.0 sang 3.0; bước chọn điểm ghi là AI chọn (nhánh cũ vẫn dùng thuật toán khi chat tắt) |
| Báo cáo 2.2.3.2, 3.2.4, 5.5.2 | Mô tả đúng luồng mới và nhánh dự phòng |

Chi tiết đối chiếu: `docs/research/thesis-diagrams/doi-chieu-3-buoc-de-xuat-2026-11-29.md`.

## Kiểm tra trước khi hoàn tất

Typecheck, test liên quan (kể cả `us25-fe-connect-source`, `us27-fe-nosubst-source`, không đổi tên hay xóa `trip-requirement-form.tsx`), build, `git diff --check`, thử trên trình duyệt với tài khoản đăng nhập, cập nhật `docs/ai-progress.md` và `docs/decisions.md`. Không cần migration nếu không đổi schema.
