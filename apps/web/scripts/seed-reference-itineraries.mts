/**
 * Ticket 10 (reference itineraries spec Q14/Q24): load the themed reference itineraries and run each through the
 * same publish gate as the Admin "Xuất bản" button (planReferenceItinerary on a sample date).
 *
 *   npx tsx scripts/seed-reference-itineraries.mts            # dry run: check only, nothing written
 *   npx tsx scripts/seed-reference-itineraries.mts --write    # upsert by slug as HIDDEN
 *   npx tsx scripts/seed-reference-itineraries.mts --publish  # upsert, then publish the ones that pass
 *   --routes=google   check with Google routes only (no stored Stadia legs), as the website does when Google is the
 *                     active provider; needs GOOGLE_MAPS_API_KEY. Default: stored Stadia legs, then live Stadia.
 *   --only=<slug>     check a single itinerary.  --show  print each day's clocks and a per-day summary.
 *
 * Development only unless --allow-production is given explicitly. Rows are matched by slug; stops by destination name.
 * Content is written by the team (Q3); sources are listed per itinerary.
 */
import "varlock/auto-load";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../packages/db/prisma/generated/client";
import { retrievePlannerCandidates } from "../src/modules/trip-planner/planner-candidates";
import { loadDestinationTravelTimeLookup } from "../src/modules/trip-planner/destination-travel-cache";
import { referenceItineraryInputSchema } from "../src/modules/reference-itinerary/reference-itinerary-contract";
import { haNoiDefaultOrigin } from "../src/modules/trip-origin/trip-origin-contract";
import { createRequire } from "node:module";

// Outside Next.js the "server-only" marker module does not resolve; it only guards client bundles, so stub it here.
const nodeModule = createRequire(import.meta.url)("node:module") as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolveFilename = nodeModule._resolveFilename;
nodeModule._resolveFilename = (request, ...rest) => request === "server-only" ? createRequire(import.meta.url).resolve("./server-only-stub.cjs") : resolveFilename(request, ...rest);
const { createGoogleRoutesProvider, createStadiaRoutesProvider, memoizeRouteProvider } = await import("../src/modules/trip-planner/planner-routes");
const { daySummaries, planIssues, planReferenceItinerary } = await import("../src/modules/reference-itinerary/reference-itinerary-plan");

const WRITE = process.argv.includes("--write") || process.argv.includes("--publish");
const PUBLISH = process.argv.includes("--publish");
const DEV_ENDPOINT = "ep-purple-pond-b3xujb8o";

type Stop = string | [name: string, minutes: number];
type Day = { stops: Stop[]; night?: string; note?: string; start?: string; end?: string };
type Seed = {
  slug: string; title: string; summary: string; themes: string[]; pace: "RELAXED" | "MODERATE" | "PACKED";
  transports: ("MOTORCYCLE" | "CAR")[]; bestMonths?: number[]; sample: string; sources: string; days: Day[];
};

const SOURCES_LOOP = "Nhóm biên soạn; tham khảo: Công viên địa chất toàn cầu UNESCO Cao nguyên đá Đồng Văn (4 cung khám phá), VnExpress cẩm nang Đồng Văn (cập nhật 23/03/2026).";
const SEEDS: Seed[] = [
  {
    slug: "cung-duong-hanh-phuc-3-ngay", title: "Cung đường Hạnh Phúc 3 ngày", themes: ["FAMOUS", "PHOTOGRAPHY"], pace: "MODERATE", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-07",
    summary: "Vòng cung kinh điển qua Quản Bạ, Yên Minh, Đồng Văn: cổng trời, làng dệt lanh, dốc Thẩm Mã, nhà của Pao, dinh họ Vương, rồi đèo Mã Pì Lèng và sông Nho Quế ở ngày cuối.",
    sources: SOURCES_LOOP,
    days: [
      { stops: ["Dốc Bắc Sum", ["Cổng trời Quản Bạ", 45], ["Núi Đôi Cô Tiên", 30], ["Làng Văn hóa du lịch cộng đồng Nặm Đăm", 60], ["Làng dệt lanh Lùng Tám", 45], "Rừng thông Yên Minh"], night: "Yên Minh", note: "Ăn trưa ở Quản Bạ hoặc Tam Sơn." },
      { stops: ["Dốc Thẩm Mã", "Làng Phố Cáo", "Dốc Chín Khoanh", "Sủng Là (Nhà của Pao)", "Phố cổ Phố Bảng", ["Dinh thự họ Vương", 60], ["Phố cổ Đồng Văn", 90]], night: "Đồng Văn", note: "Tối dạo phố cổ Đồng Văn." },
      { stops: ["Đèo Mã Pì Lèng", "Sông Nho Quế"], note: "Đi thuyền trên sông Nho Quế nếu thời tiết tốt; hỏi giá tại bến. Đầu tối về tới TP Hà Giang, kịp xe khách tối về Hà Nội." },
    ],
  },
  {
    slug: "san-may-ma-pi-leng-3-ngay", title: "Săn mây Mã Pì Lèng 3 ngày", themes: ["CLOUD_HUNTING", "PHOTOGRAPHY"], pace: "RELAXED", transports: ["MOTORCYCLE", "CAR"], bestMonths: [2, 3, 4, 5], sample: "2026-12-07",
    summary: "Đi chậm lên Đồng Văn, ngủ lại phố cổ để sáng ngày 3 có mặt ở Mã Pì Lèng lúc bình minh, khi mây thường trôi qua hẻm Tu Sản.",
    sources: "Nhóm biên soạn; tham khảo: TTXVN Vietnam Pictorial \"Cloud season on Ma Pi Leng Pass\" (31/07/2025), VnExpress \"Các điểm săn mây ở miền núi phía Bắc\" (27/10/2023).",
    days: [
      { stops: ["Dốc Bắc Sum", "Cổng trời Quản Bạ", "Núi Đôi Cô Tiên", "Làng Văn hóa du lịch cộng đồng Nặm Đăm", "Hang Lùng Khúy"], night: "Quản Bạ" },
      { stops: ["Rừng thông Yên Minh", "Dốc Thẩm Mã", ["Sủng Là (Nhà của Pao)", 45], ["Dinh thự họ Vương", 60], ["Phố cổ Đồng Văn", 90]], night: "Đồng Văn", note: "Ngủ sớm: ngày mai xuất phát trước 5 giờ." },
      { start: "05:00", stops: ["Đèo Mã Pì Lèng", "Pả Vi Thượng", "Pả Vi Hạ – Làng Văn hóa du lịch cộng đồng dân tộc Mông Pả Vi", "Thị trấn Mèo Vạc"], note: "Mây đẹp nhất lúc bình minh; mang áo ấm, đổ đèo chậm khi sương dày. Xuất phát từ 5 giờ sáng nên đầu giờ chiều chạy về TP Hà Giang kịp xe khách tối." },
    ],
  },
  {
    slug: "san-may-chieu-lau-thi-2-ngay", title: "Săn mây Chiêu Lầu Thi 2 ngày", themes: ["CLOUD_HUNTING"], pace: "RELAXED", transports: ["MOTORCYCLE", "CAR"], bestMonths: [1, 2, 9, 10, 11, 12], sample: "2026-12-07",
    summary: "Vùng phía tây Hà Giang: ngày đầu ngắm ruộng bậc thang Hoàng Su Phì và Bản Phùng, nghỉ đêm ở Hoàng Su Phì, sáng hôm sau lên đỉnh Chiêu Lầu Thi đón biển mây.",
    sources: "Nhóm biên soạn; tham khảo: VnExpress \"Săn mây trên đỉnh Chiêu Lầu Thi\" và \"Các điểm săn mây ở miền núi phía Bắc\" (27/10/2023), VnExpress \"48 giờ ở Hoàng Su Phì\" (09/08/2024).",
    days: [
      { stops: [["Ruộng bậc thang Hoàng Su Phì", 180], "Ruộng bậc thang Bản Phùng"], night: "Hoàng Su Phì", note: "Đường lên Hoàng Su Phì dài khoảng 120 km từ TP Hà Giang và nhiều cua, nên ngày đầu ít điểm." },
      { start: "05:00", stops: ["Đỉnh Chiêu Lầu Thi"], note: "Biển mây thường xuất hiện khoảng 5 giờ sáng từ tháng 9 đến tháng 2. Đoạn cuối phải leo bộ. Sau buổi sáng đón mây, chạy về tới TP Hà Giang đầu giờ chiều, thư thả chờ xe khách tối." },
    ],
  },
  {
    slug: "ban-lang-quan-ba-2-ngay", title: "Bản làng Quản Bạ 2 ngày", themes: ["CULTURE", "RELAXED"], pace: "RELAXED", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-07",
    summary: "Lịch ngắn, ít đèo: làng Tày thôn Tha và Hạ Thành, cổng trời Quản Bạ, làng Nặm Đăm, làng dệt lanh Lùng Tám và hang Lùng Khúy.",
    sources: "Nhóm biên soạn; tham khảo: Sở Văn hóa, Thể thao và Du lịch Hà Giang (làng du lịch cộng đồng), Báo Văn hóa về thôn Tha (02/08/2026).",
    days: [
      { stops: ["Làng du lịch cộng đồng thôn Tha", "Làng văn hóa du lịch cộng đồng Hạ Thành", "Cổng trời Quản Bạ", "Núi Đôi Cô Tiên"], night: "Quản Bạ" },
      { stops: ["Làng Văn hóa du lịch cộng đồng Nặm Đăm", "Làng dệt lanh Lùng Tám", "Hang Lùng Khúy"], note: "Lùng Tám: xem quy trình dệt lanh của người Mông. Chiều ghé hang Lùng Khúy rồi chạy thẳng về TP Hà Giang lúc chập tối, kịp xe khách tối." },
    ],
  },
  {
    slug: "cho-phien-dong-van-chu-nhat-3-ngay", title: "Chợ phiên Đồng Văn sáng Chủ nhật", themes: ["CULTURE", "FAMOUS"], pace: "MODERATE", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-05",
    summary: "Lịch 3 ngày, bắt đầu vào thứ Bảy để sáng Chủ nhật có mặt ở chợ phiên Đồng Văn, rồi lên cột cờ Lũng Cú, làng Lô Lô Chải và đèo Mã Pì Lèng.",
    sources: "Nhóm biên soạn; tham khảo: Giáo dục Việt Nam (25/01/2019) và Tuổi Trẻ (24/10/2026) về chợ phiên Đồng Văn sáng Chủ nhật.",
    days: [
      { stops: ["Rừng thông Yên Minh", "Dốc Thẩm Mã", ["Làng Phố Cáo", 30], "Dốc Chín Khoanh", ["Sủng Là (Nhà của Pao)", 45], ["Phố cổ Phố Bảng", 30], ["Dinh thự họ Vương", 60], ["Phố cổ Đồng Văn", 60]], night: "Đồng Văn", note: "Lịch này cần ngày 1 là thứ Bảy." },
      { start: "06:00", stops: ["Chợ phiên Đồng Văn", "Cột cờ Lũng Cú", "Lô Lô Chải", "Đèo Mã Pì Lèng"], night: "Đồng Văn", note: "Chợ đông nhất khoảng 7–10 giờ. Ngày bắt đầu từ 6 giờ nên kết thúc sớm hơn." },
      { stops: ["Sông Nho Quế", "Pả Vi Thượng", "Thị trấn Mèo Vạc"], note: "Thăm sông Nho Quế, Pả Vi và thị trấn Mèo Vạc rồi chạy về TP Hà Giang vào buổi tối, kịp chuyến xe đêm muộn về Hà Nội." },
    ],
  },
  {
    slug: "cho-phien-meo-vac-pa-vi-2-ngay", title: "Chợ phiên Mèo Vạc và làng Pả Vi", themes: ["CULTURE"], pace: "RELAXED", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-06",
    summary: "Bắt đầu sáng Chủ nhật ở chợ phiên Mèo Vạc, ghé làng Mông Pả Vi và sông Nho Quế, ngày sau đi Mã Pì Lèng, phố cổ Đồng Văn và cột cờ Lũng Cú.",
    sources: "Nhóm biên soạn; tham khảo: Nhân Dân (22/10/2021) và Báo Lào Cai (17/12/2023) về chợ phiên Mèo Vạc.",
    days: [
      { start: "05:00", stops: [["Chợ phiên Mèo Vạc", 45], ["Pả Vi Hạ – Làng Văn hóa du lịch cộng đồng dân tộc Mông Pả Vi", 60], ["Pả Vi Thượng", 20], ["Sông Nho Quế", 120], ["Thị trấn Mèo Vạc", 30]], night: "Mèo Vạc", note: "Lịch này cần ngày 1 là Chủ nhật. Người họp chợ có mặt từ 4–5 giờ sáng; nếu xuất phát từ TP Hà Giang sớm cũng tới kịp buổi chợ trước trưa." },
      { stops: ["Đèo Mã Pì Lèng", "Phố cổ Đồng Văn", "Cột cờ Lũng Cú"], note: "Tham quan tới chiều muộn ở Lũng Cú, tối mới về tới TP Hà Giang nên nghỉ lại thành phố một đêm để sáng hôm sau đi xe khách 07:00 về Hà Nội." },
    ],
  },
  {
    slug: "nhe-nhang-du-gia-3-ngay", title: "Nhẹ nhàng về Du Già 3 ngày", themes: ["RELAXED"], pace: "RELAXED", transports: ["MOTORCYCLE"], sample: "2026-12-07",
    summary: "Ít điểm mỗi ngày, dừng lâu ở các làng Tày và Mông quanh Quản Bạ, ngày cuối qua Yên Minh xuống bản Du Già yên tĩnh giữa ruộng, tắm thác khi trời ấm.",
    sources: "Nhóm biên soạn; tham khảo: các tour vòng cung Hà Giang có nghỉ đêm Du Già.",
    days: [
      { stops: [["Làng du lịch cộng đồng thôn Tha", 90], ["Làng văn hóa du lịch cộng đồng Hạ Thành", 90], "Dốc Bắc Sum", "Cổng trời Quản Bạ", "Núi Đôi Cô Tiên"], night: "Quản Bạ" },
      { stops: ["Làng Văn hóa du lịch cộng đồng Nặm Đăm", "Hang Lùng Khúy"], night: "Quản Bạ", note: "Ngày nghỉ ngơi: chỉ hai điểm buổi sáng, chiều thong thả ở Quản Bạ. Hai đêm ở Quản Bạ để không phải dọn đồ." },
      { stops: ["Làng dệt lanh Lùng Tám", "Rừng thông Yên Minh", "Thác Du Già"], note: "Đường vào Du Già hẹp và dài; đi chậm. Tháng 12–2 nước lạnh, chỉ ngắm thác. Chiều từ Du Già chạy về TP Hà Giang đầu tối, kịp xe khách tối." },
    ],
  },
  {
    slug: "diem-noi-tieng-2-ngay", title: "Những điểm nổi tiếng nhất trong 2 ngày", themes: ["FAMOUS"], pace: "PACKED", transports: ["CAR"], sample: "2026-12-07",
    summary: "Lịch dày bằng ô tô cho người ít thời gian: cổng trời, dinh họ Vương, phố cổ Đồng Văn, cột cờ Lũng Cú và đèo Mã Pì Lèng.",
    sources: SOURCES_LOOP,
    days: [
      { stops: ["Cổng trời Quản Bạ", "Rừng thông Yên Minh", ["Dinh thự họ Vương", 60], ["Phố cổ Đồng Văn", 60]], night: "Đồng Văn" },
      { stops: ["Cột cờ Lũng Cú", "Lô Lô Chải", "Đèo Mã Pì Lèng", "Pả Vi Thượng"], note: "Lịch đi dày bằng ô tô tới đầu tối ở Pả Vi, đêm mới về tới TP Hà Giang nên nghỉ lại thành phố một đêm, sáng hôm sau đi xe khách 07:00 về Hà Nội." },
    ],
  },
  {
    slug: "cuc-bac-lung-cu-2-ngay", title: "Cực Bắc Lũng Cú 2 ngày", themes: ["FAMOUS", "CULTURE"], pace: "MODERATE", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-07",
    summary: "Qua Phố Cáo, Phố Bảng, dinh họ Vương, nghỉ đêm dưới chân cột cờ Lũng Cú, sáng lên cột cờ rồi thăm làng Lô Lô Chải và đèo Mã Pì Lèng.",
    sources: "Nhóm biên soạn; tham khảo: Tạp chí Tòa án nhân dân về cột cờ Lũng Cú.",
    days: [
      { stops: ["Làng Phố Cáo", "Dốc Chín Khoanh", "Sủng Là (Nhà của Pao)", "Phố cổ Phố Bảng", ["Dinh thự họ Vương", 60], ["Phố cổ Đồng Văn", 75]], night: "Lũng Cú" },
      { stops: ["Cột cờ Lũng Cú", "Lô Lô Chải", "Đèo Mã Pì Lèng"], note: "Cột cờ mở cửa từ 7 giờ. Chiều muộn rời đèo Mã Pì Lèng, tối mới về tới TP Hà Giang nên nghỉ đêm tại thành phố để sáng hôm sau lên xe khách 07:00." },
    ],
  },
  {
    slug: "ruong-bac-thang-hoang-su-phi-2-ngay", title: "Ruộng bậc thang Hoàng Su Phì 2 ngày", themes: ["PHOTOGRAPHY", "RELAXED"], pace: "RELAXED", transports: ["MOTORCYCLE", "CAR"], bestMonths: [9, 10], sample: "2026-12-07",
    summary: "Vùng xa phía tây: làng Tày thôn Tha ở TP Hà Giang, ruộng bậc thang Hoàng Su Phì, rồi đón bình minh trên ruộng bậc thang Bản Phùng.",
    sources: "Nhóm biên soạn; tham khảo: VnExpress \"48 giờ ở Hoàng Su Phì\" (09/08/2024), Nhân Dân \"Hoàng Su Phì – miền ruộng bậc thang kỳ ảo\" (18/01/2025).",
    days: [
      { stops: ["Núi Cấm", ["Làng du lịch cộng đồng thôn Tha", 90], ["Ruộng bậc thang Hoàng Su Phì", 120]], night: "Hoàng Su Phì", note: "Chặng TP Hà Giang – Hoàng Su Phì dài, nhiều cua." },
      { start: "05:00", stops: [["Ruộng bậc thang Bản Phùng", 120]], note: "Đón bình minh sớm trên Bản Phùng (lúa chín khoảng tháng 9 đến đầu tháng 10), sau đó chạy khoảng 120 km về TP Hà Giang đầu giờ chiều, kịp xe khách tối." },
    ],
  },
  {
    slug: "mua-tam-giac-mach-4-ngay", title: "Mùa tam giác mạch 4 ngày", themes: ["FLOWER_SEASON", "PHOTOGRAPHY"], pace: "MODERATE", transports: ["MOTORCYCLE", "CAR"], bestMonths: [10, 11], sample: "2026-12-07",
    summary: "Đi vào tháng 10–11 để gặp hoa tam giác mạch quanh Sủng Là, Phố Cáo và Lũng Cú.",
    sources: "Nhóm biên soạn; tham khảo: VnExpress cẩm nang Đồng Văn (mùa tam giác mạch tháng 10–11).",
    days: [
      { stops: ["Dốc Bắc Sum", "Cổng trời Quản Bạ", "Núi Đôi Cô Tiên", "Làng Văn hóa du lịch cộng đồng Nặm Đăm", "Hang Lùng Khúy"], night: "Quản Bạ" },
      { stops: ["Rừng thông Yên Minh", "Dốc Thẩm Mã", ["Làng Phố Cáo", 30], "Dốc Chín Khoanh", ["Sủng Là (Nhà của Pao)", 45], ["Phố cổ Phố Bảng", 30], ["Dinh thự họ Vương", 75]], night: "Đồng Văn", note: "Không hái hoa; hỏi chủ ruộng trước khi vào chụp ảnh." },
      { stops: ["Cột cờ Lũng Cú", "Lô Lô Chải", "Phố cổ Đồng Văn"], night: "Đồng Văn" },
      { stops: [["Đèo Mã Pì Lèng", 60], ["Sông Nho Quế", 120], ["Pả Vi Thượng", 30], ["Thị trấn Mèo Vạc", 45]], note: "Đi qua Mã Pì Lèng, sông Nho Quế và Mèo Vạc rồi chạy về TP Hà Giang buổi tối, kịp chuyến xe đêm về Hà Nội." },
    ],
  },
  {
    slug: "vong-cung-day-du-6-ngay", title: "Vòng cung đầy đủ 6 ngày", themes: ["FAMOUS", "CULTURE"], pace: "MODERATE", transports: ["MOTORCYCLE", "CAR"], sample: "2026-12-07",
    summary: "Lịch dài cho người muốn đi đủ: thành phố, Quản Bạ, Yên Minh, Đồng Văn, Lũng Cú, Mèo Vạc, có thời gian ở các làng văn hóa.",
    sources: SOURCES_LOOP,
    days: [
      { stops: ["Núi Cấm", "Làng du lịch cộng đồng thôn Tha", "Làng văn hóa du lịch cộng đồng Hạ Thành", "Dốc Bắc Sum", "Cổng trời Quản Bạ"], night: "Quản Bạ" },
      { stops: ["Núi Đôi Cô Tiên", "Làng Văn hóa du lịch cộng đồng Nặm Đăm", "Hang Lùng Khúy", "Làng dệt lanh Lùng Tám"], night: "Yên Minh" },
      { stops: ["Rừng thông Yên Minh", "Dốc Thẩm Mã", ["Làng Phố Cáo", 30], "Dốc Chín Khoanh", ["Sủng Là (Nhà của Pao)", 45], ["Phố cổ Phố Bảng", 30], ["Dinh thự họ Vương", 75]], night: "Đồng Văn" },
      { stops: ["Cột cờ Lũng Cú", "Lô Lô Chải", "Phố cổ Đồng Văn"], night: "Đồng Văn" },
      { stops: [["Đèo Mã Pì Lèng", 60], ["Sông Nho Quế", 120], ["Pả Vi Thượng", 30], ["Thị trấn Mèo Vạc", 45]], night: "Mèo Vạc" },
      { stops: ["Pả Vi Hạ – Làng Văn hóa du lịch cộng đồng dân tộc Mông Pả Vi"], note: "Thong thả buổi sáng ở làng Mông Pả Vi Hạ rồi chạy hơn 4 giờ về TP Hà Giang từ cuối buổi sáng, kịp xe khách tối." },
    ],
  },
];
/** Slugs replaced in DATA-02; --write soft-deletes them so the old address stops listing. */
const RETIRED_SLUGS = ["ruong-bac-thang-hoang-su-phi-3-ngay"];

const minute = (clock?: string) => {
  if (!clock) return null;
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
};

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("DATABASE_URL missing");
  const endpoint = new URL(url).hostname.split(".")[0]!.replace(/-pooler$/, "");
  if (endpoint !== DEV_ENDPOINT && !process.argv.includes("--allow-production")) throw Error("Refusing a database outside Development (pass --allow-production explicitly).");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const rows = await db.destination.findMany({ where: { deletedAt: null }, select: { id: true, name: true, visibility: true } });
    const byName = new Map(rows.map(row => [row.name, row]));
    const google = process.argv.includes("--routes=google");
    const routes = memoizeRouteProvider(
      google ? createGoogleRoutesProvider({ apiKey: () => process.env.GOOGLE_MAPS_API_KEY }) : createStadiaRoutesProvider(),
    );
    const plan = {
      candidates: (ids: readonly string[]) => retrievePlannerCandidates(db as never, ids),
      routes,
      travelLookup: (transport: "MOTORCYCLE" | "CAR", list: readonly { id: string; latitude: number; longitude: number; revision?: string }[]) =>
        loadDestinationTravelTimeLookup(db as never, list, transport, google ? "GOOGLE_MAPS" : "STADIA_MAPS"),
    };
    const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
    const summary: { slug: string; passes: boolean; written: boolean; published: boolean; issues: string[] }[] = [];
    for (const seed of SEEDS.filter(item => !only || item.slug === only)) {
      const missing = seed.days.flatMap(day => day.stops.map(stop => (typeof stop === "string" ? stop : stop[0]))).filter(name => !byName.get(name));
      if (missing.length) { summary.push({ slug: seed.slug, passes: false, written: false, published: false, issues: [`Không có điểm: ${missing.join(", ")}`] }); continue; }
      const input = referenceItineraryInputSchema.parse({
        slug: seed.slug, title: seed.title, summary: seed.summary, durationDays: seed.days.length, transports: seed.transports, themes: seed.themes, pace: seed.pace,
        bestMonths: seed.bestMonths ?? [], sourceNote: seed.sources, reviewedAt: "2026-11-30",
        days: seed.days.map((day, index) => ({
          dayIndex: index + 1, overnightTown: day.night ?? null, note: day.note ?? null, startMinute: minute(day.start), endMinute: minute(day.end),
          stops: day.stops.map(stop => ({ destinationId: byName.get(typeof stop === "string" ? stop : stop[0])!.id, plannedDurationMinutes: typeof stop === "string" ? null : stop[1] })),
        })),
      });
      const names = new Map(rows.map(row => [row.id, row.name]));
      const checked = await planReferenceItinerary(
        { durationDays: input.durationDays, pace: input.pace, days: input.days.map(day => ({ dayIndex: day.dayIndex, startMinute: day.startMinute ?? null, endMinute: day.endMinute ?? null, stops: day.stops.map(stop => ({ destinationId: stop.destinationId, plannedDurationMinutes: stop.plannedDurationMinutes ?? null })) })) },
        {
          startDate: process.argv.find(arg => arg.startsWith("--date="))?.slice(7) ?? seed.sample,
          transport: seed.transports[0]!,
          wayToHaGiang: "COACH",
          origin: haNoiDefaultOrigin(),
          isSampleOrigin: true,
        },
        plan,
      );
      const issues = [...checked.unavailableDestinationIds.map(id => `Điểm không công khai: ${names.get(id)}`), ...planIssues(checked, names).map(issue => issue.message)];
      let written = false, published = false;
      if (WRITE) {
        const data = {
          slug: input.slug, title: input.title, summary: input.summary, durationDays: input.durationDays, transports: input.transports, themes: input.themes, pace: input.pace,
          bestMonths: input.bestMonths, sourceNote: input.sourceNote ?? null, reviewedAt: new Date("2026-11-30T00:00:00.000Z"),
        };
        const days = input.days.map(day => ({
          dayIndex: day.dayIndex, overnightTown: day.overnightTown ?? null, note: day.note ?? null, startMinute: day.startMinute ?? null, endMinute: day.endMinute ?? null,
          stops: { create: day.stops.map((stop, index) => ({ order: index + 1, destinationId: stop.destinationId, plannedDurationMinutes: stop.plannedDurationMinutes ?? null })) },
        }));
        const publish = PUBLISH && checked.passes;
        const gate = publish ? { visibility: "VISIBLE" as const, publishedAt: new Date(), publishedValidation: { sampleStartDate: seed.sample, transport: seed.transports[0], checkedAt: new Date().toISOString(), checks: checked.checks.map(c => ({ key: c.key, status: c.status })), daySummary: daySummaries(checked), source: "seed-reference-itineraries" } } : { visibility: "HIDDEN" as const };
        await db.$transaction(async tx => {
          const existing = await tx.referenceItinerary.findUnique({ where: { slug: input.slug }, select: { id: true } });
          if (existing) await tx.referenceItinerary.update({ where: { id: existing.id }, data: { ...data, ...gate, deletedAt: null, days: { deleteMany: {}, create: days } } });
          else await tx.referenceItinerary.create({ data: { ...data, ...gate, days: { create: days } } });
        });
        written = true; published = publish;
      }
      if (process.argv.includes("--show")) {
        const clock = (m: number | null) => m == null ? "--:--" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const outboundLeg = checked.journeyPlan?.legs.find(l => l.kind === "OUTBOUND");
        const returnLeg = checked.journeyPlan?.legs.find(l => l.kind === "RETURN");
        console.log(`  [${seed.slug}] hubDepart=${clock(outboundLeg?.startMinute ?? null)} arrivalAtHub=${clock(checked.coach?.return.arrivalAtHubMinute ?? null)} returnDrive=${returnLeg?.route.durationSeconds != null ? Math.round(returnLeg.route.durationSeconds / 60) : "?"}p+${returnLeg?.restMinutes ?? 0}p returnCoach=${checked.coach?.return.label ?? "N/A"}`);
        for (const day of checked.days) console.log(`  ${seed.slug} D${day.day} ${day.date}: ${day.stops.map(stop => `${clock(stop.arrivalMinute)}-${clock(stop.departureMinute)} ${stop.destination.name} [${stop.inbound?.status ?? "start"}${stop.inbound?.durationSeconds ? ` ${Math.round(stop.inbound.durationSeconds / 60)}p` : ""}]`).join(" | ")}`);
        for (const row of daySummaries(checked)) console.log(`  = D${row.day}: ${row.stopCount} điểm, ${clock(row.startMinute)}–${clock(row.endMinute)}, trống trước 17:00: ${row.idleBefore17Minutes} phút${row.returnCoachLabel ? `, chuyến về: ${row.returnCoachLabel}` : ""}`);
      }
      summary.push({ slug: seed.slug, passes: checked.passes, written, published, issues });
    }
    if (WRITE && !only) {
      const retired = await db.referenceItinerary.updateMany({ where: { slug: { in: RETIRED_SLUGS }, deletedAt: null }, data: { deletedAt: new Date(), visibility: "HIDDEN" } });
      if (retired.count) console.log(`Retired ${retired.count}: ${RETIRED_SLUGS.join(", ")}`);
    }
    for (const row of summary) console.log(`${row.passes ? "PASS" : "FAIL"} ${row.published ? "VISIBLE" : row.written ? "HIDDEN" : "-"} ${row.slug}${row.issues.length ? `\n    ${row.issues.slice(0, 6).join("\n    ")}` : ""}`);
  } finally {
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
