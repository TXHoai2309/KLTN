-- =====================================================================
-- DATA-02 (spec §Vòng 3, S3): two new destinations for regions the suggested trips could not fill.
-- Evidence: docs/analysis/22-destination-data-2026-11-30.md.
-- Visible at once (spec Q21, owner decision 2026-11-30). Coordinates from OpenStreetMap nodes.
-- Durations and opening hours have no source: they are estimates, as for the other roadside points
-- (file 19); the 05:00 opening of the Bản Phùng viewpoint follows VnExpress (sunrise "từ khoảng 5 giờ").
-- Fixed ids; one transaction; re-running changes nothing further.
-- Applied to Development 2026-11-30. NOT applied to Production.
-- After applying: npx tsx scripts/populate-destination-travel-time.mts (Stadia legs for the new pairs).
-- =====================================================================
BEGIN;

INSERT INTO "destination" ("id", "name", "description", "shortDescription", "area", "category",
  "latitude", "longitude", "suggestedDurationMinutes", "minimumDurationMinutes", "isOutdoor", "visibility",
  "aliases", "locationVerified", "locationEvidence", "bestVisitTime", "bestMonths", "visitNotes", "updatedAt")
VALUES
  ('hg-data02-ruong-bac-thang-ban-phung', 'Ruộng bậc thang Bản Phùng',
   'Điểm ngắm ruộng bậc thang ở xã Bản Phùng, một trong các xã có ruộng bậc thang được xếp hạng di tích quốc gia danh lam thắng cảnh của Hoàng Su Phì. Người dân ở đây chủ yếu là người Nùng và La Chí; nhiều homestay nhà sàn quanh khu ruộng.',
   'Điểm ngắm ruộng bậc thang Hoàng Su Phì, đẹp lúc bình minh và mùa lúa chín.', 'Hoàng Su Phì', 'thiên nhiên – điểm ngắm cảnh',
   22.787874, 104.5851111, 90, 45, true, 'VISIBLE', ARRAY['Ban Phung', 'Bản Phùng'], false,
   'OpenStreetMap node 4739889869 (tourism=viewpoint "Điểm chụp ảnh bản Phùng"), tra 2026-11-30',
   'Bình minh (từ khoảng 5 giờ); lúa chín khoảng đầu tháng 9 đến đầu tháng 10', ARRAY[9, 10],
   'Không giẫm lên các mỏm đá như sừng trâu trên ruộng: đó là mộ của người La Chí.', now()),

  ('hg-data02-thon-tha', 'Làng du lịch cộng đồng thôn Tha',
   'Làng người Tày gần trung tâm Hà Giang với hơn một trăm nhà sàn truyền thống. Khách có thể dạo quanh làng và ruộng, ăn cơm cùng gia đình, nghe hát Then, đàn Tính do đội văn nghệ của làng biểu diễn. Năm 2026 làng được Hiệp hội Du lịch Việt Nam vinh danh là làng du lịch cộng đồng tốt nhất năm 2025.',
   'Làng nhà sàn người Tày gần TP Hà Giang, hát Then, đàn Tính.', 'TP Hà Giang', 'làng du lịch – bản làng',
   22.8341861, 104.947372, 120, 60, false, 'VISIBLE', ARRAY['Thon Tha', 'Thôn Tha'], false,
   'OpenStreetMap node 14211665901 (tourism=information "Community Tourism Thon Tha"), tra 2026-11-30',
   NULL, ARRAY[]::integer[], 'Biểu diễn văn nghệ cần hẹn trước với hợp tác xã của thôn.', now())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "content_source" ("id", "destinationId", "title", "url", "author", "publisher", "publishedOn", "claim", "position")
VALUES
  ('hg-data02-ban-phung-src-1', 'hg-data02-ruong-bac-thang-ban-phung', 'VnExpress – 48 giờ ở Hoàng Su Phì',
   'https://vnexpress.net/48-gio-o-hoang-su-phi-4779015.html', 'Tâm Anh', 'VnExpress', '2024-08-09',
   'Bản Phùng: ngắm bình minh từ khoảng 5 giờ; mùa lúa chín khoảng 2/9–10/10; homestay nhà sàn; tránh mộ La Chí trên ruộng.', 0),
  ('hg-data02-ban-phung-src-2', 'hg-data02-ruong-bac-thang-ban-phung', 'Nhân Dân – Hoàng Su Phì, miền ruộng bậc thang kỳ ảo',
   'https://nhandan.vn/hoang-su-phi-mien-ruong-bac-thang-ky-ao-post856598.html', 'Lữ Mai', 'Nhân Dân', '2025-01-18',
   '675 ha ruộng bậc thang ở 11 xã, trong đó có Bản Phùng, là di tích quốc gia danh lam thắng cảnh.', 1),
  ('hg-data02-ban-phung-src-3', 'hg-data02-ruong-bac-thang-ban-phung', 'OpenStreetMap – node 4739889869',
   'https://www.openstreetmap.org/node/4739889869', NULL, 'OpenStreetMap (ODbL)', NULL, 'Tọa độ điểm chụp ảnh bản Phùng.', 2),
  ('hg-data02-thon-tha-src-1', 'hg-data02-thon-tha', 'Báo Văn hóa – Thôn Tha, bình yên dưới những tầng mây',
   'https://baovanhoa.vn/du-lich/bai-1-thon-tha-binh-yen-duoi-nhung-tang-may-252850.html', 'Bạch Nguyệt', 'Báo Văn hóa', '2026-08-02',
   'Thôn Tha, phường Hà Giang 1: người Tày, hơn một trăm nhà sàn, hát Then, đàn Tính; làng du lịch cộng đồng tốt nhất 2025 (VITA Awards 2026).', 0),
  ('hg-data02-thon-tha-src-2', 'hg-data02-thon-tha', 'Vietnam News – Discovering peaceful Tha Village in Hà Giang',
   'https://vietnamnews.vn/life-style/875313/discovering-peaceful-tha-village-in-ha-giang.html', NULL, 'Việt Nam News', NULL,
   'Thôn Tha cách trung tâm TP Hà Giang khoảng 5 km về phía cửa khẩu Thanh Thủy.', 1),
  ('hg-data02-thon-tha-src-3', 'hg-data02-thon-tha', 'OpenStreetMap – node 14211665901',
   'https://www.openstreetmap.org/node/14211665901', NULL, 'OpenStreetMap (ODbL)', NULL, 'Tọa độ điểm thông tin du lịch cộng đồng thôn Tha.', 2)
ON CONFLICT ("id") DO NOTHING;

-- Opening hours: every day. Viewpoint 05:00–18:30 (public road, sunrise per VnExpress); village 07:00–17:00 (estimate).
WITH spec("destinationId", opens, closes) AS (VALUES
  ('hg-data02-ruong-bac-thang-ban-phung', 300, 1110),
  ('hg-data02-thon-tha', 420, 1020)
)
INSERT INTO "opening_day" ("id", "destinationId", "dayOfWeek", "status")
SELECT s."destinationId" || '-' || lower(w::text), s."destinationId", w, 'OPEN'::"OpeningStatus"
FROM spec s CROSS JOIN unnest(enum_range(NULL::"Weekday")) AS w
JOIN "destination" d ON d."id" = s."destinationId"
ON CONFLICT DO NOTHING;

WITH spec("destinationId", opens, closes) AS (VALUES
  ('hg-data02-ruong-bac-thang-ban-phung', 300, 1110),
  ('hg-data02-thon-tha', 420, 1020)
)
INSERT INTO "opening_interval" ("id", "openingDayId", "opensAtMinute", "closesAtMinute")
SELECT od."id" || '-i1', od."id", s.opens, s.closes
FROM spec s JOIN "opening_day" od ON od."destinationId" = s."destinationId" AND od."status" = 'OPEN'
ON CONFLICT DO NOTHING;

COMMIT;

-- Check (expect 2 rows, 7 opening days and 3 sources each):
-- SELECT d."name", (SELECT count(*) FROM "opening_day" od WHERE od."destinationId" = d."id") AS days,
--        (SELECT count(*) FROM "content_source" s WHERE s."destinationId" = d."id") AS sources
-- FROM "destination" d WHERE d."id" LIKE 'hg-data02-%';
