-- =====================================================================
-- Ticket 09 (reference itineraries): destination data from
-- docs/analysis/19-destination-data-verification-2026-11-30.md.
-- Needs migration 20261130120000_destination_best_months_mountain_pass.
-- Matches rows by name so it runs the same on Development and Production.
-- One transaction; re-running changes nothing further.
-- Values without a source are left as they are (estimates stay estimates).
-- Applied to Development 2026-11-30. NOT applied to Production.
-- =====================================================================
BEGIN;

-- 1. Phố cổ Phố Bảng: the seed point was the commune centre; OSM node 7972991446 is the old street (~200 m away).
UPDATE "destination"
SET "latitude" = 23.2540971, "longitude" = 105.1835024,
    "locationEvidence" = 'OpenStreetMap node 7972991446 (place=neighbourhood "Phố cổ Phố Bảng"), tra 2026-11-30',
    "contentRevision" = "contentRevision" + 1, "updatedAt" = now()
WHERE "name" = 'Phố cổ Phố Bảng' AND "deletedAt" IS NULL AND ("latitude" <> 23.2540971 OR "longitude" <> 105.1835024);

-- 2. Sunday markets.
--    Mèo Vạc: sellers arrive from 4–5 am (Báo Lào Cai 17/12/2023; Nhân Dân 22/10/2021). The 05:00 floor is the
--    planner's earliest window; the closing time (12:00) still has only travel-site sources.
UPDATE "opening_interval" oi SET "opensAtMinute" = 300
FROM "opening_day" od JOIN "destination" d ON d."id" = od."destinationId"
WHERE oi."openingDayId" = od."id" AND od."status" = 'OPEN' AND od."dayOfWeek" = 'SUNDAY'
  AND d."name" = 'Chợ phiên Mèo Vạc' AND oi."opensAtMinute" <> 300;
--    Visit length: 1.5–2 h at Đồng Văn, 2–3 h at Mèo Vạc (vietnamtourism.com, low confidence; minimums unchanged).
--    contentRevision is not bumped: it keys the travel-time cache, and the location is unchanged.
UPDATE "destination" SET "suggestedDurationMinutes" = 90, "updatedAt" = now()
WHERE "name" = 'Chợ phiên Đồng Văn' AND "deletedAt" IS NULL AND "suggestedDurationMinutes" IS DISTINCT FROM 90;
UPDATE "destination" SET "suggestedDurationMinutes" = 120, "updatedAt" = now()
WHERE "name" = 'Chợ phiên Mèo Vạc' AND "deletedAt" IS NULL AND "suggestedDurationMinutes" IS DISTINCT FROM 120;

-- 3. Ticket prices with evidence (file 19 §11). Prices may change; the page shows them as reference.
UPDATE "destination" SET "ticketPrice" = '30.000 đ/người (trẻ em 15.000 đ)', "ticketVerification" = 'VERIFIED',
  "ticketEvidence" = 'QĐ 24/2022/QĐ-UBND Hà Giang (hiệu lực 01/12/2022); NQ 39/2025/NQ-HĐND Tuyên Quang theo lsvn.vn 26/01/2026', "updatedAt" = now()
WHERE "name" = 'Hang Lùng Khúy' AND "deletedAt" IS NULL AND "ticketPrice" IS DISTINCT FROM '30.000 đ/người (trẻ em 15.000 đ)';
UPDATE "destination" SET "ticketPrice" = '30.000 đ/lượt', "ticketVerification" = 'UNKNOWN',
  "ticketEvidence" = 'Znews 16/02/2026 (https://lifestyle.zingnews.vn/lan-dau-ban-phao-hoa-giao-thua-tai-cot-co-lung-cu-post1628586.html); QĐ 24/2022 ghi 40.000 đ, chưa đọc bảng NQ 39/2025', "updatedAt" = now()
WHERE "name" = 'Cột cờ Lũng Cú' AND "deletedAt" IS NULL AND "ticketPrice" IS DISTINCT FROM '30.000 đ/lượt';
UPDATE "destination" SET "ticketPrice" = '30.000 đ/người lớn, 10.000 đ/trẻ em', "ticketVerification" = 'UNKNOWN',
  "ticketEvidence" = 'QĐ 24/2022/QĐ-UBND Hà Giang; mức theo NQ 39/2025 Tuyên Quang chưa xác minh', "updatedAt" = now()
WHERE "name" = 'Dinh thự họ Vương' AND "deletedAt" IS NULL AND "ticketPrice" IS DISTINCT FROM '30.000 đ/người lớn, 10.000 đ/trẻ em';
UPDATE "destination" SET "ticketPrice" = '10.000 đ/khách', "ticketVerification" = 'UNKNOWN',
  "ticketEvidence" = 'VnExpress https://vnexpress.net/cam-nang-du-lich-dong-van-4641450.html (19/08/2023, cập nhật 23/03/2026)', "updatedAt" = now()
WHERE "name" = 'Sủng Là (Nhà của Pao)' AND "deletedAt" IS NULL AND "ticketPrice" IS DISTINCT FROM '10.000 đ/khách';

-- 4. Mountain passes (spec Q11): drives over them after sunset get an advisory.
UPDATE "destination" SET "isMountainPass" = true, "updatedAt" = now()
WHERE "name" IN ('Đèo Mã Pì Lèng', 'Dốc Thẩm Mã', 'Dốc Chín Khoanh', 'Dốc Bắc Sum') AND "deletedAt" IS NULL AND "isMountainPass" = false;

-- 5. Cloud and sunrise viewpoints with a press source (file 19 §12).
--    Chiêu Lầu Thi: clouds September–February, best around 05:00 (VnExpress 27/10/2023). Open from 05:00.
UPDATE "destination" SET "bestMonths" = ARRAY[1, 2, 9, 10, 11, 12], "updatedAt" = now()
WHERE "name" = 'Đỉnh Chiêu Lầu Thi' AND "deletedAt" IS NULL AND "bestMonths" IS DISTINCT FROM ARRAY[1, 2, 9, 10, 11, 12];
--    Mã Pì Lèng: clouds over Tu Sản at sunrise (VNA Vietnam Pictorial 31/07/2025). An open road: from 05:00.
UPDATE "opening_interval" oi SET "opensAtMinute" = 300
FROM "opening_day" od JOIN "destination" d ON d."id" = od."destinationId"
WHERE oi."openingDayId" = od."id" AND od."status" = 'OPEN'
  AND d."name" IN ('Đỉnh Chiêu Lầu Thi', 'Đèo Mã Pì Lèng') AND oi."opensAtMinute" > 300;
--    Cột cờ Lũng Cú has a ticket gate and no source for opening before 07:00: unchanged.

-- Check (Development 2026-11-30): 4 passes; Chiêu Lầu Thi and Mã Pì Lèng open 05:00 on every open day.
-- SELECT "name", "isMountainPass", "bestMonths", "ticketPrice" FROM "destination"
-- WHERE "isMountainPass" OR cardinality("bestMonths") > 0 OR "ticketPrice" IS NOT NULL ORDER BY 1;

COMMIT;
