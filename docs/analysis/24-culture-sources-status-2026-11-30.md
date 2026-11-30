# Ticket 11: danh sách nguồn văn hóa và trạng thái (30/11/2026)

Ticket: [.scratch/reference-itineraries/issues/11-culture-content-from-original-sources.md](../../.scratch/reference-itineraries/issues/11-culture-content-from-original-sources.md). Môi trường: DB Dev (`ep-purple-pond-b3xujb8o`). Prod chưa có gì.

Mọi nguồn là bài báo gốc của cơ quan báo chí trong nước. Không dùng file tổng hợp trên Scribd, Studocu hay blog du lịch.

## 1. Bài văn hóa (CultureContent)

Nguồn soạn: [21-culture-articles-2026-11-30.md](21-culture-articles-2026-11-30.md). Nạp bằng `apps/web/scripts/seed-culture-articles.mts`.

| Bài | Nguồn gốc | Điểm đến gắn kèm | Trạng thái |
|---|---|---|---|
| Chợ tình Khâu Vai | Nhân Dân, 16.7.2021 | Chợ tình Khâu Vai, Thị trấn Mèo Vạc | Đã nhập, ẩn, chờ Admin duyệt |
| Lễ hội Gầu Tào | VOV, 28.2.2021 | Chưa gắn | Đã nhập, ẩn, chờ Admin duyệt |
| Khèn Mông | VietNamNet, 5.3.2023 | Thị trấn Mèo Vạc | Đã nhập, ẩn, chờ Admin duyệt |
| Lễ cầu mưa người Lô Lô | VietnamPlus, 7.6.2022 | Chợ tình Khâu Vai | Đã nhập, ẩn, chờ Admin duyệt |
| Dệt lanh Lùng Tám | VietnamPlus, 14.6.2026 | Làng dệt lanh Lùng Tám | Đã nhập, ẩn, chờ Admin duyệt |
| Thắng cố | VnExpress, 6.10.2013 | Chợ phiên Đồng Văn | Đã nhập, ẩn, chờ Admin duyệt |
| Lễ hội hoa tam giác mạch | VietnamPlus, 4.8.2026 | Sủng Là (Nhà của Pao), Cột cờ Lũng Cú, Phố cổ Đồng Văn | Đã nhập, ẩn, chờ Admin duyệt |
| Người Pu Péo, cúng thần rừng | Nhân Dân, 13.2.2021 | Chưa gắn | Đã nhập, ẩn, chờ Admin duyệt |

## 2. Tài liệu RAG

Bản Markdown trong `docs/fixtures/`, bản DOCX trong `outputs/`, tạo bằng `apps/web/scripts/build-culture-rag-docs.py`. Mỗi mục có dòng `Nguồn: [S#]` và mục cuối "TÀI LIỆU THAM KHẢO". Trước khi tải lên đã chạy qua bộ kiểm tra file, trích xuất và gắn nguồn của app: mọi đoạn nội dung đều nhận được mã nguồn.

| Tài liệu | ID trên Dev | Đoạn | Trạng thái |
|---|---|---|---|
| Lễ hội và tín ngưỡng ([md](../fixtures/rag-le-hoi-tin-nguong.md)) | `cmx3guadv0010uc9wmka59cjd` | 11 | Đã tải lên, đã lập chỉ mục (INDEXED), **chưa duyệt** cho hỏi đáp công khai |
| Các dân tộc ([md](../fixtures/rag-cac-dan-toc.md)) | `cmx3guv5b0012uc9weh8lth27` | 8 | Đã tải lên, đã lập chỉ mục (INDEXED), **chưa duyệt** |
| Nghề thủ công ([md](../fixtures/rag-nghe-thu-cong.md)) | `cmx3gvcb00014uc9w1qazofhf` | 6 | Đã tải lên, đã lập chỉ mục (INDEXED), **chưa duyệt** |
| Ẩm thực ([md](../fixtures/rag-am-thuc.md)) | `cmx3gvutf0016uc9wv9odh09p` | 7 | Đã tải lên, đã lập chỉ mục (INDEXED), **chưa duyệt** |

### Nguồn dùng trong tài liệu RAG

| Nguồn | Ngày | Dùng ở |
|---|---|---|
| [Nhân Dân – Khâu Vai lãng mạn chợ tình](https://nhandan.vn/khau-vai-lang-man-cho-tinh-post655405.html) | 16.7.2021 | Lễ hội |
| [VOV – Gau Tao Festival of the Mong](https://english.vov.vn/en/your-vietnam/gau-tao-festival-of-the-mong-840075.vov) | 28.2.2021 | Lễ hội |
| [VietnamPlus – Praying for rain ritual of Lo Lo ethnic group](https://en.vietnamplus.vn/praying-for-rain-ritual-of-lo-lo-ethnic-group/229779.vnp) | 7.6.2022 | Lễ hội |
| [VietnamPlus – Nghi lễ cúng tổ tiên của người Lô Lô](https://www.vietnamplus.vn/nghi-le-cung-to-tien-giao-duc-dao-ly-uong-nuoc-nho-nguon-cua-nguoi-lo-lo-post1064238.vnp) | 1.10.2025 | Lễ hội, Dân tộc |
| [Nhân Dân – Rừng tàn thì làng mạt](https://nhandan.vn/rung-tan-thi-lang-mat-post635317.html) | 13.2.2021 | Lễ hội, Dân tộc |
| [Báo Văn hóa – Lễ hội múa trống dân tộc Giáy](https://baovanhoa.vn/van-hoa-du-lich-dan-toc-thieu-so/le-hoi-mua-trong-dan-toc-giay-66383.html) | 15.1.2024 | Lễ hội |
| [VietnamPlus – Lễ hội hoa Tam giác mạch 2026](https://www.vietnamplus.vn/tuyen-quang-le-hoi-hoa-tam-giac-mach-2026-se-khai-mac-ngay-611-tai-dong-van-post1128128.vnp) | 4.8.2026 | Lễ hội |
| [VietnamPlus – Vietnam's Co Lao ethnic group preserves cultural traits](https://en.vietnamplus.vn/vietnams-co-lao-ethnic-group-preserves-cultural-traits/243299.vnp) | 11.10.2022 | Lễ hội, Dân tộc |
| [Việt Nam News – Red Cờ Lao ethnic group preserves culture identity](https://vietnamnews.vn/life-style/1345156/red-co-lao-ethnic-group-preserves-culture-identity.html) | 15.10.2022 | Dân tộc |
| [Nhân Dân – Dân tộc Giáy](https://nhandan.vn/dan-toc-giay-post723941.html) | 24.10.2022 | Dân tộc |
| [Nhân Dân – Vẻ đẹp sặc sỡ của trang phục dân tộc Lô Lô](https://nhandan.vn/anh-ve-dep-sac-so-cua-trang-phuc-dan-toc-lo-lo-post727145.html) | 28.11.2022 | Dân tộc |
| [VietNamNet – Khèn panpipes, a cultural icon of the Mông people](https://vietnamnet.vn/en/khen-panpipes-a-cultural-icon-of-the-mong-people-2117118.html) | 5.3.2023 | Dân tộc, Nghề |
| [VietnamPlus – Lùng Tám, ngôi làng dệt lanh](https://www.vietnamplus.vn/lung-tam-ngoi-lang-det-lanh-luu-giu-hon-van-hoa-nguoi-mong-giua-cao-nguyen-da-post1114609.vnp) | 14.6.2026 | Nghề |
| [Nhân Dân – Thắm tươi sắc lanh Lùng Tám](https://nhandan.vn/tham-tuoi-sac-lanh-lung-tam-post853901.html) | 4.1.2025 | Dân tộc, Nghề |
| [VietnamPlus – Nghề làm hương truyền thống không dùng hóa chất ở Hà Giang](https://www.vietnamplus.vn/photo-nghe-lam-huong-truyen-thong-khong-dung-hoa-chat-o-ha-giang-post811774.vnp) | 18.8.2022 | Nghề |
| [Việt Nam News – Nùng U ethnic minorities maintain traditional incense making](https://vietnamnews.vn/society/1142908/nung-u-ethnic-minorities-maintain-traditional-incense-making.html) | 8.2.2022 | Nghề |
| [VnExpress – Bên nồi thắng cố sôi lục bục](https://vnexpress.net/ben-noi-thang-co-soi-luc-buc-2887609.html) | 6.10.2013 | Ẩm thực |
| [VietnamPlus – 4 món ngon tiêu biểu khi đến Hà Giang](https://www.vietnamplus.vn/4-mon-ngon-tieu-bieu-du-khach-khong-nen-bo-lo-khi-den-ha-giang-post906596.vnp) | 9.11.2023 | Ẩm thực |
| [Việt Nam News – Bitter medicine: Hà Giang rice porridge](https://vietnamnews.vn/life-style/1779825/bitter-medicine-ha-giang-rice-porridge.html) | 21.4.2026 | Ẩm thực |
| [Cổng văn bản Chính phủ – Nghị quyết 202/2025/QH15](https://vanban.chinhphu.vn/?docid=213930&pageid=27160) | 2025 | Ghi chú địa giới, cả 4 tài liệu |

## 3. Còn thiếu

- **Đan gùi:** chưa có nguồn báo chính thống về Hà Giang. Bài VnExpress "Nghề đan gùi ở vùng cao" (31.1.2022) viết về người Raglai ở Bình Thuận nên không dùng.
- **Danh hiệu di sản chưa đối chiếu văn bản gốc:** dệt lanh Lùng Tám (2016) và cúng thần rừng Pu Péo (2012) chỉ ghi là "một số nguồn cho biết", không đưa vào tài liệu RAG. Lễ cúng tổ tiên Lô Lô (2012) và lễ sau thu hoạch Cờ Lao Đỏ (2022) lấy theo VietnamPlus.
- **Bài Gầu Tào và Pu Péo** chưa gắn điểm đến: Dev chưa có điểm đến cho Thanh Vân hay Củng Chá.
- **Duyệt:** Admin cần mở từng bài văn hóa để hiện, và cấp quyền hỏi đáp công khai cho 4 tài liệu RAG ở trang `/admin/rag`.
