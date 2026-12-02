# Tổng hợp thay đổi ngày 02/12 và 03/12/2026

Nhánh: `feat/planner-ui-polish` (đã push đến `0359372`)

Tài liệu ghi **trạng thái cuối cùng**. Mục nào đã bị thay bằng cách làm mới thì chỉ ghi cách mới. Phần 02/12 viết theo mô tả của các commit.

## 1. Ngày 02/12/2026

### Lập lịch và kiểm tra hành trình
- Thêm nút **Tự xếp lịch** ở `/trips/new`, có bảng kiểm tra 4 nhóm trước khi lưu. (`dedeed06`)
- Sửa tay lịch trước khi lưu: thêm, xóa, đổi thứ tự, chuyển ngày, đổi giờ, hoàn tác. Mỗi thay đổi được kiểm tra lại. (`5dad4220`)
- Nút **Lưu tạm** trên thanh công cụ: vẽ lại lịch và bản đồ theo bản đã sửa. (`3e1c0c0a`, `df07ce6b`)
- Giờ lái dài và lái đêm chỉ là lưu ý màu vàng, không chặn lưu. (`d795bb76`, `109074ad`)
- Thêm bộ đo 20 tình huống cho planner. (`4b90c2f7`)
- Điểm không xếp được giờ không còn bị báo "chưa đủ dữ liệu". (`42b8214d`)

### Cách đi lên Hà Giang
- Giờ khởi hành chuyển ra ngoài form. Cách đi chọn trong hộp "Nơi xuất phát". (`64efd4e0`)
- Thêm máy bay hoặc tàu ra Hà Nội, rồi đi xe khách hoặc thuê xe tự lái. (`e1fd2db0`)
- Người ở xa đi xe khách thì trung chuyển qua Hà Nội. (`35d77487`)
- Làm rõ phần chọn nơi xuất phát và cách đi. (`f97bf9dc`)

### Chi phí và giao diện
- Bảng chi phí dự kiến dùng chung cho form, planner và chuyến đã lưu. (`7b1edfe9`)
- Form có ô ngân sách cả nhóm. (`35d77487`)
- Làm gọn `/trips/new`. (`f09cb294`)
- Làm lại giao diện chi phí, chặng đi xa, trình sửa lịch và bảng kiểm tra. (`0feea7a8`)

### Tìm bạn đồng hành
- Xếp hạng theo điểm phù hợp 0–100% thay vì lọc cứng. Chặng trung chuyển là "tự túc", không tính giá. (`6e7c97b8`)
- Sửa đổ bóng ô chọn điểm đến. (`04534329`)

### Trang Khám phá
- Gõ không dấu vẫn tìm được điểm đến. Gõ có dấu thì phải khớp đúng dấu. Ưu tiên khớp theo tên. (`e46a4253`, `f1e0e3b6`)
- Ô tìm kiếm chỉ còn một nút xóa và dùng được trên màn hình hẹp. (`2a5eb2a3`)

## 2. Ngày 03/12/2026

### Lập lịch
- Ưu tiên cách chia ngày còn giờ nghỉ trưa. (`685606bf`)
- Tra giá vé xe khách theo tỉnh của điểm đi. (`e35b5cc5`)

### Trang tạo chuyến đi
- Bấm "Rời trang" thì xóa nháp, không hiện lại ở lần sau. (`6758de74`)
- Ô ngân sách rõ hơn: có viền, cao 44px, có ví dụ. (`68d87f79`)
- Ô "Tên địa điểm xuất phát" bo góc, cao 44px, một vòng viền khi bấm vào. Danh sách gợi ý có biểu tượng ghim. (`bea5194a`)

### Chọn homestay mỗi đêm
- Thẻ "Nghỉ tối" gợi ý tối đa 3 homestay, có nút mở Google Maps. Nơi đã chọn được lưu cùng chuyến đi. (`6bed906e`)
- Xếp theo **thời gian lái xe thật** thay vì đường chim bay, bỏ nơi lái quá 25 phút. (`0f4a5b6f`)
- Đường đi đã tìm được nhớ 24 giờ để đỡ gọi lại dịch vụ chỉ đường. (`0f4a5b6f`)

### Chi phí
- Dùng giá homestay, xe thuê và nhiên liệu đã thu thập, không gọi SerpAPI để ước tính. (`7436ecc6`)
- Chỗ nghỉ chia 3 mức homestay: Tiết kiệm, Tầm trung, Cao cấp. (`7436ecc6`)
- Đêm đã chọn homestay thì tính theo giá nơi đó. (`88c406da`)
- Có dưới 3 homestay có giá ở gần thì dùng giá tham khảo và ghi rõ. (`88c406da`)
- Không nhập giá vé nghĩa là miễn phí, hiển thị "miễn phí: …". (`7436ecc6`, `88c406da`)
- Các khoản trong ngày xếp theo thứ tự hành trình, tiền xăng làm tròn 1.000đ, dòng nguồn gọn hơn. (`88c406da`)
- Nguồn giá vé hiển thị là "Bảng giá tham khảo". Dữ liệu vẫn lấy từ giá quản trị nhập. (`88c406da`)

### Database
- Thêm giá trị `KLTN_CRAWLER` vào enum `ExternalPlaceProvider`. Migration `20261203090000` đã áp lên Neon.

### Gộp master và push
- Gộp `origin/master` hai lần (`bc1dfa6f`, `0359372`), không có conflict. Phần ADR-67 đến ADR-72 trong đó do thành viên khác làm.

## 3. Tồn đọng

### Test
Lần chạy sau khi gộp master: 5406 đạt, **29 hỏng**, 239 bỏ qua. Cả 29 lỗi cũng xảy ra trên `origin/master`.

- 21 lỗi `companion-interactions`: bài test không xử lý được file CSS mà component mới nạp.
- 8 lỗi khác: `trips-travel-day-tabs`, `tripsage-concierge-timeline` (2), `tripsage-web`, `tripsage-chat-client-source`, `editorial-display-transform`, `reference-itinerary`, `tripsage-s14-s6`.
- `tripsage-web` là test chống chèn lệnh từ nội dung web, chưa tìm nguyên nhân, nên xem sớm.

### Chưa kiểm tra
- Giao diện trên trang thật.
- Dịch vụ chỉ đường thật cho gợi ý homestay (test dùng tuyến giả).
- Test tích hợp Postgres `chosen-lodging-save`.

### Chưa làm
- Chưa tạo pull request, chưa merge vào `master`.
- Trang sửa chuyến đã lưu chưa tính chi phí theo homestay đã chọn.
- Dữ liệu homestay còn tên rác (`nothing`, `ViVi homestay is NOT up here!`).
- Giá ăn uống vẫn là bảng cố định.
- Tìm bạn đồng hành vẫn xếp hạng cả bài đã đóng tuyển.
- `docs/ai-progress.md` chưa ghi các thay đổi này.
