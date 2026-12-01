"""Build ticket-11 culture RAG documents as Markdown (docs/fixtures) and DOCX (outputs).

Format matches the original-sources parser (explicit-section-sources-v2): one Heading 1 per
section, a closing "Nguồn: [S#]" paragraph per section, and a final "TÀI LIỆU THAM KHẢO"
heading whose entries read "[S#] <title> <url>". Titles avoid "/" so the parser keeps them.
"""
import sys
sys.stdout.reconfigure(encoding="utf-8")
from pathlib import Path
import docx

ROOT = Path(sys.argv[1])
NOTE = ("Ghi chú địa giới: từ ngày 01.7.2025, địa bàn tỉnh Hà Giang cũ thuộc tỉnh Tuyên Quang "
        "(Nghị quyết 202 năm 2025 của Quốc hội). Tên huyện trong bài là tên cũ theo nguồn báo.")

SRC = {
    "nq202": ("Cổng văn bản Chính phủ – Nghị quyết 202 năm 2025 của Quốc hội về sắp xếp đơn vị hành chính cấp tỉnh", "https://vanban.chinhphu.vn/?docid=213930&pageid=27160"),
    "khauvai": ("Nhân Dân – Khâu Vai lãng mạn chợ tình (16.7.2021)", "https://nhandan.vn/khau-vai-lang-man-cho-tinh-post655405.html"),
    "gautao": ("VOV – Gau Tao Festival of the Mong (28.2.2021)", "https://english.vov.vn/en/your-vietnam/gau-tao-festival-of-the-mong-840075.vov"),
    "caumua": ("VietnamPlus – Praying for rain ritual of Lo Lo ethnic group (7.6.2022)", "https://en.vietnamplus.vn/praying-for-rain-ritual-of-lo-lo-ethnic-group/229779.vnp"),
    "lolototien": ("VietnamPlus – Nghi lễ cúng tổ tiên, giáo dục đạo lý uống nước nhớ nguồn của người Lô Lô (1.10.2025)", "https://www.vietnamplus.vn/nghi-le-cung-to-tien-giao-duc-dao-ly-uong-nuoc-nho-nguon-cua-nguoi-lo-lo-post1064238.vnp"),
    "pupeo": ("Nhân Dân – Rừng tàn thì làng mạt (13.2.2021)", "https://nhandan.vn/rung-tan-thi-lang-mat-post635317.html"),
    "giaytrong": ("Báo Văn hóa – Lễ hội múa trống dân tộc Giáy (15.1.2024)", "https://baovanhoa.vn/van-hoa-du-lich-dan-toc-thieu-so/le-hoi-mua-trong-dan-toc-giay-66383.html"),
    "tgm": ("VietnamPlus – Tuyên Quang: Lễ hội hoa Tam giác mạch 2026 sẽ khai mạc ngày 6.11 tại Đồng Văn (4.8.2026)", "https://www.vietnamplus.vn/tuyen-quang-le-hoi-hoa-tam-giac-mach-2026-se-khai-mac-ngay-611-tai-dong-van-post1128128.vnp"),
    "colao": ("VietnamPlus – Vietnam's Co Lao ethnic group preserves cultural traits (11.10.2022)", "https://en.vietnamplus.vn/vietnams-co-lao-ethnic-group-preserves-cultural-traits/243299.vnp"),
    "colaodo": ("Việt Nam News – Red Cờ Lao ethnic group preserves culture identity (15.10.2022)", "https://vietnamnews.vn/life-style/1345156/red-co-lao-ethnic-group-preserves-culture-identity.html"),
    "giay": ("Nhân Dân – Dân tộc Giáy (24.10.2022)", "https://nhandan.vn/dan-toc-giay-post723941.html"),
    "lolotp": ("Nhân Dân – Vẻ đẹp sặc sỡ của trang phục dân tộc Lô Lô (28.11.2022)", "https://nhandan.vn/anh-ve-dep-sac-so-cua-trang-phuc-dan-toc-lo-lo-post727145.html"),
    "khen": ("VietNamNet – Khèn panpipes, a cultural icon of the Mông people (5.3.2023)", "https://vietnamnet.vn/en/khen-panpipes-a-cultural-icon-of-the-mong-people-2117118.html"),
    "lanhvnp": ("VietnamPlus – Lùng Tám, ngôi làng dệt lanh lưu giữ hồn văn hóa người Mông giữa cao nguyên đá (14.6.2026)", "https://www.vietnamplus.vn/lung-tam-ngoi-lang-det-lanh-luu-giu-hon-van-hoa-nguoi-mong-giua-cao-nguyen-da-post1114609.vnp"),
    "lanhnd": ("Nhân Dân – Thắm tươi sắc lanh Lùng Tám (4.1.2025)", "https://nhandan.vn/tham-tuoi-sac-lanh-lung-tam-post853901.html"),
    "huonglinhho": ("VietnamPlus – Nghề làm hương truyền thống không dùng hóa chất ở Hà Giang (18.8.2022)", "https://www.vietnamplus.vn/photo-nghe-lam-huong-truyen-thong-khong-dung-hoa-chat-o-ha-giang-post811774.vnp"),
    "huongnungu": ("Việt Nam News – Nùng U ethnic minorities maintain traditional incense making (8.2.2022)", "https://vietnamnews.vn/society/1142908/nung-u-ethnic-minorities-maintain-traditional-incense-making.html"),
    "thangco": ("VnExpress – Bên nồi thắng cố sôi lục bục (6.10.2013)", "https://vnexpress.net/ben-noi-thang-co-soi-luc-buc-2887609.html"),
    "4mon": ("VietnamPlus – 4 món ngon tiêu biểu du khách không nên bỏ lỡ khi đến Hà Giang (9.11.2023)", "https://www.vietnamplus.vn/4-mon-ngon-tieu-bieu-du-khach-khong-nen-bo-lo-khi-den-ha-giang-post906596.vnp"),
    "autau": ("Việt Nam News – Bitter medicine: Hà Giang rice porridge (21.4.2026)", "https://vietnamnews.vn/life-style/1779825/bitter-medicine-ha-giang-rice-porridge.html"),
    "khauvaivne": ("VnExpress – Chợ tình Khâu Vai, Hà Giang (8.5.2015)", "https://vnexpress.net/cho-tinh-khau-vai-ha-giang-3210472.html"),
    "khauvaict": ("Tạp chí Công Thương – Rộn ràng chợ tình vùng cao (22.5.2014)", "https://tapchicongthuong.vn/ron-rang-cho-tinh-vung-cao-35083.htm"),
    "gautaohsp": ("Báo Thế giới và Việt Nam – Đến với Lễ hội Gầu Tào của người Mông ở Hoàng Su Phì (25.9.2022)", "https://baoquocte.vn/den-voi-le-hoi-gau-tao-cua-nguoi-mong-o-hoang-su-phi-199579.html"),
    "tgmct": ("Tạp chí Công Thương – Gây thương nhớ hoa Tam giác mạch Hà Giang (15.10.2020)", "https://tapchicongthuong.vn/gay-thuong-nho-hoa-tam-giac-mach-ha-giang-75743.htm"),
}

# Each document: (file stem, docx name, title, topic, sections[(heading, [paragraph|("bullets",[...])], [source keys])])
DOCS = [
 ("rag-le-hoi-tin-nguong", "RAG_Le_hoi_va_tin_nguong.docx",
  "Lễ hội và tín ngưỡng các dân tộc vùng Hà Giang", "Lễ hội, tín ngưỡng", [
  ("Chợ tình Khâu Vai họp khi nào, có nguồn gốc ra sao", [
    "Chợ tình Khâu Vai, còn gọi là chợ Phong Lưu, ở xã Khâu Vai, huyện Mèo Vạc cũ. Chợ họp mỗi năm một lần vào ngày 27 tháng 3 âm lịch.",
    "Truyện kể dân gian nói về chàng Ba người Nùng và nàng Út người Giáy yêu nhau nhưng bị hai họ ngăn cấm. Để tránh xung đột, hai người chia tay và hẹn mỗi năm gặp lại một ngày ở Khâu Vai. Dân làng sau đó dựng miếu Ông, miếu Bà. Báo Nhân Dân ghi phiên chợ có từ năm 1919; một số báo khác nói chợ có từ hàng trăm năm, nên mốc khởi đầu chưa thống nhất.",
    "Ở chợ, người Giáy và người Nùng hát Cọi, người Tày hát sli, lượn; mọi người ăn uống, nghe khèn, múa. Tập quán xã hội và tín ngưỡng chợ Phong Lưu Khâu Vai đã vào Danh mục di sản văn hóa phi vật thể quốc gia (Quyết định 1952 của Bộ Văn hóa, Thể thao và Du lịch).",
  ], ["khauvai"]),
  ("Không khí phiên chợ tình Khâu Vai: người ta đến làm gì, nghe và thấy gì", [
    "Theo Tạp chí Công Thương (2014), từ chiều tối ngày 26 tháng 3 âm lịch, người ta đã rủ nhau xuống chợ. Chợ họp từ chập tối đến sáng hôm sau, và người đi chợ không chủ yếu để mua bán: nhiều người đến để gặp lại người xưa, hàn huyên một đêm rồi trở về với cuộc sống thường ngày.",
    "VnExpress (2015) tả phụ nữ mặc những bộ trang phục đẹp nhất, đàn ông ăn mặc chỉnh tề; tiếng khèn Mông và những điệu hát giao duyên vang lên, người dân dâng hương ở miếu Ông, miếu Bà. Bài báo mô tả người đi chợ háo hức, và nói rằng ở phiên chợ này những ghen tuông thường tình không hiện hữu.",
    "Nhân Dân (2021) ghi lại cảnh từng nhóm khoảng 5 đến 7 nam nữ tụ lại giữa chợ để hát giao duyên; lời hát là nỗi nhớ và tình yêu, và có người đi chợ chỉ để tìm lại người xưa. Tác giả bài viết nhận xét những phút gặp gỡ ấy \"thật nhân văn\".",
    "Ngoài tiếng hát, chợ còn có ẩm thực vùng cao như mèn mén, thắng cố, lẩu dê, thịt treo, đậu chúa, và các trò chơi như đu quay, bập bênh, đánh sảng, chọi chim (VnExpress, 2015).",
    "Theo Nhân Dân, miếu Ông, miếu Bà và phiên chợ có từ năm 1919. Trước năm 1991, người đi chợ chủ yếu là người địa phương; từ năm 1992, có thêm khách từ Cao Bằng, Bắc Kạn, Tuyên Quang. Đây là mô tả từ các bài báo đăng năm 2014, 2015 và 2021; chương trình cụ thể mỗi năm có thể khác.",
  ], ["khauvai", "khauvaivne", "khauvaict"]),
  ("Lễ hội Gầu Tào của người Mông là gì, tổ chức vào lúc nào", [
    "Gầu Tào là lễ hội mùa xuân của người Mông, để tạ ơn trời và thần linh, cầu sức khỏe, mùa màng; các cặp vợ chồng hiếm muộn đến để cầu con. Theo VOV, ở xã Thanh Vân (Quản Bạ cũ) lễ diễn ra từ mùng 3 đến mùng 6 tháng Giêng âm lịch.",
    "Trung tâm lễ hội là cây nêu tre cao khoảng 7 m, dựng giữa làng khoảng một tuần trước ngày hội. Trên ngọn treo chai rượu, bó lúa và tấm vải đỏ. Phần hội có thi leo cột lấy lễ vật, hát, múa và trò chơi dân gian.",
    "Thời gian và cách tổ chức khác nhau giữa các xã; có nơi lễ do một gia đình hay dòng họ đứng ra tổ chức theo chu kỳ nhiều năm. Nên hỏi lịch cụ thể của từng xã trước khi đi.",
  ], ["gautao"]),
  ("Lễ hội Gầu Tào ở Hoàng Su Phì diễn ra như thế nào", [
    "Báo Thế giới và Việt Nam (2022) mô tả lễ hội Gầu Tào của người Mông ở Hoàng Su Phì, tổ chức vào tháng 9, đúng lúc lúa chín, tại xã Tả Sử Choóng. Bài báo cũng ghi thời gian lễ hội truyền thống là từ mùng 1 Tết đến 15 tháng Giêng.",
    "Cây nêu thường là cây sa mộc, ngọn hướng về phía Đông. Đồ cúng gồm đầu lợn, một đôi gà luộc, xôi, cơm, bó lúa, bắp ngô. Trên cây nêu người ta treo gà, rượu, lúa và đậu tương. Khi cây nêu được dựng lên, lễ hội bắt đầu.",
    "Thanh niên thi leo cây nêu để lấy miếng vải đỏ ở ngọn; không giới hạn thời gian leo nhưng phải lấy được trong ngày. Phần hội có đánh yến, đánh sảng, bắn nỏ, đi cà kheo, múa khèn, đua ngựa và hát đối đáp. Hát đối đáp là nội dung có đông người tham gia nhất; người thua tặng quà cho người thắng, và bài báo ghi nhiều cặp trai gái nên duyên từ những cuộc hát này.",
    "Trong bài của VOV (2021), một người dân nói muốn lễ hội giữ nguyên nét truyền thống để người Mông trẻ hiểu văn hóa của mình. Thời gian và cách tổ chức khác nhau giữa các nơi, nên cần hỏi lịch cụ thể trước khi đi.",
  ], ["gautaohsp", "gautao"]),
  ("Lễ cầu mưa của người Lô Lô diễn ra như thế nào", [
    "Người Lô Lô sống chủ yếu ở Đồng Văn và Mèo Vạc cũ. Khi nắng hạn, họ làm lễ cầu mưa để xin mưa thuận gió hòa. VietnamPlus mô tả một lần tái hiện nghi lễ ở xã Khâu Vai năm 2022, trong dịp chợ Phong Lưu.",
    "Lễ vật gồm một con lợn, một con gà trống, một quả bầu khô, bát nước, giấy tiền, bốn chén rượu và bốn nén hương tượng trưng bốn phương. Các cô gái múa theo nhịp trống đồng và tiếng đàn nhị; chủ lễ khấn rồi vẩy rượu ra bốn hướng.",
    "Đây là mô tả một buổi trình diễn ở Khâu Vai, không phải nghi lễ tại làng Lô Lô Chải; thời điểm và trình tự có thể khác giữa các nhóm Lô Lô.",
  ], ["caumua"]),
  ("Lễ cúng tổ tiên của người Lô Lô ở Lũng Cú", [
    "Người Lô Lô ở xã Lũng Cú tổ chức lễ cúng tổ tiên hằng năm vào ngày 14 tháng 7 âm lịch tại nhà trưởng họ. Lễ được công nhận là di sản văn hóa phi vật thể quốc gia năm 2012.",
    "Lễ vật bắt buộc gồm bò, lợn, gà, xôi, rượu, tiền vàng, đèn dầu và một đôi trống đồng (trống cái lớn, trống đực nhỏ). Trống đồng chỉ được đánh trong các lễ lớn của cộng đồng hay dòng họ.",
    "Nét riêng của lễ là người hóa trang \"Ma cỏ\", mặc bộ đồ bện từ cỏ lấy trên núi, nhảy lễ đến hết nghi lễ và không được ăn, nói hay vấp ngã. Lễ gồm ba phần: hiến tế, tưởng nhớ và tiễn đưa tổ tiên; phần tiễn đưa bắt đầu khi trời tối, đốt lửa giữa sân và kéo dài tới rạng sáng.",
    "Theo VietnamPlus, \"Ma cỏ\" (Ghà Lu Ngang) mặc bộ đồ bện từ cỏ \"Su choeo\" lấy trên núi \"Chun ta\", và bài báo gọi đây là nét độc đáo nhất của nghi lễ.",
  ], ["lolototien"]),
  ("Lễ cúng thần rừng của người Pu Péo", [
    "Người Pu Péo ở thôn Củng Chá, xã Phố Là (Đồng Văn cũ) cúng thần rừng hằng năm vào ngày 6 tháng 6 âm lịch ở bìa rừng sau làng. Với họ, cúng thần rừng cũng là cúng tổ tiên, vì truyền thuyết kể tổ tiên sống sót qua trận lụt nhờ bám vào cây cổ thụ.",
    "Lễ vật gồm dê có sừng, hai đôi gà, mâm bánh, trứng luộc, bảy chén rượu, bát nước, muối và bảy con ngựa giấy đen. Đi kèm là lệ cấm chặt cây, săn bẫy thú, cắt dây leo trong rừng thiêng.",
  ], ["pupeo"]),
  ("Lễ hội múa trống của người Giáy ở Mèo Vạc", [
    "Người Giáy ở Mèo Vạc tổ chức lễ hội múa trống mỗi năm một lần, vào thời khắc đầu năm mới. Lễ vật gồm gà, bánh chưng, thịt treo, rượu và hương.",
    "Trưởng bản làm lễ xin hạ trống; thầy cúng khấn cầu được mùa, người và gia súc khỏe mạnh. Trống được khiêng qua từng nhà trong bản, các cặp trai gái hát làn điệu Giáy và mọi người múa vòng quanh trống. Báo không nêu ngày âm lịch cụ thể.",
  ], ["giaytrong"]),
  ("Lễ sau thu hoạch của người Cờ Lao Đỏ", [
    "Người Cờ Lao Đỏ ở Hoàng Su Phì có lễ sau thu hoạch để tạ ơn trời đất, thần linh và tổ tiên. Lễ vật gồm thịt gà, thịt lợn luộc, xôi nếp, rượu trắng, hoa quả, tiền vàng và hương. Theo VietnamPlus (10.2022), lễ này được đưa vào danh mục di sản văn hóa phi vật thể quốc gia trong năm 2022. Bài không nêu ngày tổ chức cụ thể.",
  ], ["colao"]),
  ("Lễ hội hoa tam giác mạch tổ chức khi nào, ở đâu", [
    "Lễ hội hoa tam giác mạch được tổ chức lần đầu năm 2015 và duy trì hằng năm. Năm 2026 là lần thứ XII; theo kế hoạch công bố tháng 8.2026, khai mạc tối 6.11 tại Quảng trường Thanh niên, xã Đồng Văn. Mùa hoa thường từ tháng 10 đến tháng 12.",
    "Địa phương gieo khoảng 400 ha hoa, ở khu Nhà của Pao, làng Lũng Cẩm, khu cột cờ Lũng Cú, sông Nho Quế và dốc Thẩm Mã. Ngày khai mạc có thể thay đổi; nên xem thông báo mới nhất của tỉnh.",
  ], ["tgm"]),
  ("Mùa hoa tam giác mạch trông như thế nào, nên ngắm ở đâu", [
    "Theo Tạp chí Công Thương (2020), hoa tam giác mạch nở từ cuối tháng 9 đến tháng 11, đẹp nhất vào độ sắp tàn, khi cánh hoa đổi từ trắng sang hồng rồi đỏ thẫm. Bài báo viết rằng đến Hà Giang vào tháng 10 và 11 thì đâu đâu cũng thấy sắc hoa. VietnamPlus ghi hoa nở từ tháng 10 đến tháng 12, nên thời điểm đẹp nhất thay đổi theo từng năm và từng nơi.",
    "Bài của Tạp chí Công Thương cũng nhắc chợ phiên sáng Chủ nhật ở Lũng Cẩm, nơi có người Mông và người Lô Lô, và hoàng hôn màu hồng trên đèo Mã Pí Lèng.",
    "Với lễ hội năm 2026, VietnamPlus cho biết chủ đề là \"Âm vang miền đá\"; phần khai mạc kéo dài khoảng 90 phút với nghệ thuật và giao lưu lửa trại, có thêm chương trình nhạc rock \"Tinh thần đá\" lần thứ hai và các trò chơi dân gian ở những xã thuộc Công viên địa chất. Khoảng 400 ha hoa được trồng theo ba đợt. Đây là thông tin từ bài đăng ngày 4.8.2026 về kế hoạch; chưa có nguồn xác nhận lễ hội diễn ra đúng như kế hoạch.",
  ], ["tgmct", "tgm"]),
 ]),
 ("rag-cac-dan-toc", "RAG_Cac_dan_toc.docx",
  "Các dân tộc trên Cao nguyên đá và vùng Hà Giang", "Dân tộc", [
  ("Người Mông trên Cao nguyên đá Đồng Văn", [
    "Người Mông chiếm đa số dân cư trên Cao nguyên đá Đồng Văn. Cây khèn sáu ống tre gắn vào bầu gỗ có mặt trong lễ hội, đám cưới và tang lễ; con trai Mông thường học khèn từ nhỏ.",
    "Phụ nữ Mông ở Lùng Tám (Quản Bạ cũ) vẫn trồng lanh, se sợi, dệt vải, nhuộm chàm và vẽ sáp ong. Theo phong tục, mỗi phụ nữ Mông phải tự may ít nhất một bộ trang phục từ lanh.",
  ], ["khen", "lanhnd"]),
  ("Người Lô Lô ở Lũng Cú, trang phục Lô Lô có gì đặc biệt", [
    "Bản Lô Lô Chải dưới chân núi Rồng, xã Lũng Cú, là nơi tập trung người Lô Lô Hoa; khách lên cột cờ Lũng Cú thường ghé thăm bản. Nhà trình tường lợp ngói là kiến trúc đặc trưng ở đây.",
    "Trong các nhánh Lô Lô, trang phục Lô Lô Hoa sặc sỡ nhất. Bộ đồ nữ gồm khăn, áo, quần, tạp dề, dây lưng, xà cạp, váy và giày, đi kèm trang sức bạc hoặc nhôm. Áo Lô Lô đen màu chàm, tay áo hẹp thường có 9 vòng vải nhiều màu.",
    "Người Lô Lô dùng đôi trống đồng trong lễ cúng tổ tiên ngày 14 tháng 7 âm lịch, lễ đã được công nhận di sản văn hóa phi vật thể quốc gia năm 2012.",
  ], ["lolotp", "lolototien"]),
  ("Người Pu Péo ở Củng Chá", [
    "Pu Péo là một trong những dân tộc ít người nhất Việt Nam; Báo Nhân Dân ghi cả nước khoảng 700 người. Thôn Củng Chá, xã Phố Là (Đồng Văn cũ) có hơn 30 hộ, giữ gần 200 ha rừng nguyên sinh và hai khu rừng thiêng. Nhiều nhà làm bằng đất trình tường để hạn chế chặt cây.",
  ], ["pupeo"]),
  ("Người Giáy sống ở đâu, có phong tục gì", [
    "Người Giáy sống ở Lào Cai, Hà Giang, Lai Châu và Yên Bái; theo điều tra năm 2019 có 67.858 người. Tiếng Giáy thuộc nhóm Tày – Thái. Phụ nữ Giáy ở Hà Giang mặc váy xòe và áo dài tứ thân.",
    "Người Giáy thờ tổ tiên với ba bát hương; mỗi dòng họ thờ một loài vật riêng. Bộ nhạc cụ trống, chiêng, pí lè dùng trong lễ hội, đám cưới, đám tang. Họ làm lúa nước, đan lát tre mây và chế tác bạc.",
  ], ["giay"]),
  ("Người Cờ Lao ở Hoàng Su Phì và Đồng Văn", [
    "Người Cờ Lao có ba nhánh Xanh, Đỏ, Trắng, sống ở Hoàng Su Phì và Đồng Văn. Theo VietnamPlus, nhóm có hơn 4.000 người. Mỗi bản thường 15–20 hộ cùng dòng họ, nhà đất lợp cỏ tranh, thờ tổ tiên 3–4 đời. Họ trồng lúa ruộng bậc thang, ngô, kiều mạch.",
    "Người Cờ Lao Đỏ (khoảng hơn 1.000 người, chủ yếu ở xã Túng Sán, Hoàng Su Phì) mặc trang phục nhuộm chàm: áo năm thân xẻ đến hông, viền cổ và cửa tay bằng vải màu. Mùa đẹp nhất khi đến các bản Cờ Lao Đỏ là tháng 9–10, lúc ruộng bậc thang chín vàng.",
  ], ["colao", "colaodo"]),
 ]),
 ("rag-nghe-thu-cong", "RAG_Nghe_thu_cong.docx",
  "Nghề thủ công truyền thống vùng Hà Giang: dệt lanh, làm hương, làm khèn", "Nghề thủ công", [
  ("Dệt lanh ở Lùng Tám làm như thế nào", [
    "Xã Lùng Tám (Quản Bạ cũ) cách thành phố Hà Giang khoảng 50 km. Hợp tác xã dệt lanh đặt ở thôn Hợp Tiến, bên sông Miện. Quy trình làm vải lanh có khoảng 40 bước, từ gieo hạt, tách sợi, se và nối sợi đến dệt, giặt, nhuộm.",
    "Vải dệt xong được lăn sáp ong cho mềm, rồi nhuộm chàm và phơi nắng nhiều lần để màu đậm, bền. Hoa văn vẽ bằng sáp ong nóng: chỗ có sáp không ăn màu chàm nên để lại họa tiết sáng.",
    "Một số cơ sở trong xã đón khách, bán khăn, túi, ví, váy áo và cho khách thử se sợi, dệt vải.",
  ], ["lanhvnp", "lanhnd"]),
  ("Nghề làm hương truyền thống ở Hà Giang", [
    "Ở xã Linh Hồ (Vị Xuyên cũ), chân hương làm từ cây mai già khoảng 2–3 năm, xẻ đốt, chẻ và ngâm nước 1–2 tháng. Bột hương làm từ vỏ quế rừng và lá cây rừng làm keo, phơi khô, giã mịn. Người làm nhúng cán vào nước rồi lăn trên bột nhiều lượt; hương phải phơi nắng to. Làng nghề không dùng hóa chất.",
    "Người Nùng U ở thôn Hạ Lập, xã Bằng Lang (Quang Bình cũ) cũng làm hương thủ công từ cành mai, vỏ quế và lá rừng, chỉ làm được vào ngày nắng. Từ năm 2016 đã có các nhóm sở thích làm hương để giữ nghề.",
  ], ["huonglinhho", "huongnungu"]),
  ("Khèn Mông được làm như thế nào", [
    "Khèn Mông có sáu ống tre dài ngắn khác nhau cắm vào bầu khèn, thường bằng gỗ thông; lưỡi gà bằng đồng là bộ phận kim loại duy nhất. Khèn kêu cả khi thổi ra lẫn hút vào.",
    "Làm khèn không có khuôn chung; người thợ dựa vào kinh nghiệm và đôi tai để chỉnh tiếng từng ống. Ở Mèo Vạc cũ vẫn có nghệ nhân làm khèn.",
  ], ["khen"]),
 ]),
 ("rag-am-thuc", "RAG_Am_thuc.docx",
  "Ẩm thực vùng cao Hà Giang: thắng cố, mèn mén, cháo ấu tẩu, bánh cuốn", "Ẩm thực", [
  ("Thắng cố là món gì, ăn ở đâu", [
    "Thắng cố là món hầm của người Mông, có ở hầu hết các chợ phiên vùng cao. Truyền thống nấu bằng thịt ngựa; nay nhiều quán dùng thịt bò, trâu, lợn vì thịt ngựa hiếm và đắt. Trong nồi có thịt, xương, tiết và nội tạng, ninh nhiều giờ với thảo quả, quế, hồi.",
    "Thắng cố ăn nóng, kèm rượu ngô; ở chợ phiên, bát thắng cố gắn với chuyện trò, gặp gỡ. Nguyên liệu và hương vị mỗi nơi một khác.",
  ], ["thangco", "4mon"]),
  ("Mèn mén làm từ gì", [
    "Mèn mén là món của người Mông làm từ bột ngô: chọn ngô già, tẽ hạt, xay bằng cối đá, sàng, trộn nước rồi đồ hai lần trên bếp. VietnamPlus cho biết mèn mén, cháo ấu tẩu, thắng cố và thịt lợn cắp nách của Hà Giang nằm trong Top 100 món ăn đặc sản Việt Nam.",
  ], ["4mon"]),
  ("Cháo ấu tẩu có an toàn không, ăn ở đâu", [
    "Cháo ấu tẩu nấu từ củ ấu tẩu ngâm nước vo gạo một đêm, ninh nhừ, rồi nấu với gạo tẻ, gạo nếp và chân giò. Một nồi lớn chỉ dùng vài củ.",
    "Ấu tẩu là cây thuốc có độc tính; người Mông có cách chế biến riêng để giảm độc. Không nên tự nấu, chỉ nên ăn ở quán quen nấu món này. Người dân hay ăn cháo vào buổi tối. Báo Việt Nam News (4.2026) nhắc tới quán của bà Ngần gần sân vận động Mèo Vạc, bán bánh cuốn và cháo ấu tẩu hơn 40 năm.",
  ], ["4mon", "autau"]),
  ("Bánh cuốn và thịt lợn cắp nách", [
    "Bánh cuốn ở Hà Giang ăn với nước chấm hầm từ xương lợn hoặc gà thay cho nước mắm pha.",
    "Lợn cắp nách nặng khoảng 4–10 kg, nuôi thả, được quay, nướng, hấp hoặc nướng trong ống tre, thường ăn kèm rượu ngô hoặc rượu táo mèo.",
  ], ["autau", "4mon"]),
 ]),
]


def build(stem, docx_name, title, topic, sections):
    codes = {}
    for _, _, keys in sections:
        for k in keys:
            codes.setdefault(k, f"S{len(codes) + 1}")
    sections = [("Ghi chú địa giới", [NOTE], ["nq202"])] + list(sections)
    codes = {}
    for _, _, keys in sections:
        for k in keys:
            codes.setdefault(k, f"S{len(codes) + 1}")
    md = [f"# {title}", ""]
    d = docx.Document()
    d.add_heading(title, level=1)
    for heading, paragraphs, keys in sections:
        md += [f"## {heading}", ""]
        d.add_heading(heading, level=1)
        for p in paragraphs:
            md += [p, ""]
            d.add_paragraph(p)
        line = "Nguồn: " + ", ".join(f"[{codes[k]}]" for k in keys)
        md += [line, ""]
        d.add_paragraph(line)
    md += ["## TÀI LIỆU THAM KHẢO", ""]
    d.add_heading("TÀI LIỆU THAM KHẢO", level=1)
    for k, code in codes.items():
        t, u = SRC[k]
        assert "/" not in t, t
        md.append(f"- [{code}] {t} {u}")
        d.add_paragraph(f"[{code}] {t} {u}")
    (ROOT / "docs" / "fixtures" / f"{stem}.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    d.save(ROOT / "outputs" / docx_name)
    return codes


for stem, name, title, topic, sections in DOCS:
    codes = build(stem, name, title, topic, sections)
    print(stem, name, topic, len(sections), "sections", list(codes.values()))
