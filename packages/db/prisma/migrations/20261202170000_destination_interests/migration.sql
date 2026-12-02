-- Explore "loại hình" becomes the five trip-form interests, many per destination (2026-12-02).
-- `interests` is the source of truth; `category` becomes its derived display label.

-- CreateEnum
CREATE TYPE "DestinationInterest" AS ENUM ('NATURE', 'CULTURE_HISTORY', 'ETHNIC_VILLAGES', 'ADVENTURE', 'RELAXATION');

-- AlterTable
ALTER TABLE "destination" ADD COLUMN "interests" "DestinationInterest"[] DEFAULT ARRAY[]::"DestinationInterest"[];

-- Backfill 1: map the retired single category onto the new taxonomy.
UPDATE "destination" SET "interests" = CASE lower("category")
  WHEN 'công viên địa chất'            THEN ARRAY['NATURE','CULTURE_HISTORY','ADVENTURE']::"DestinationInterest"[]
  WHEN 'thiên nhiên – thắng cảnh'      THEN ARRAY['NATURE']::"DestinationInterest"[]
  WHEN 'thiên nhiên – điểm ngắm cảnh'  THEN ARRAY['NATURE']::"DestinationInterest"[]
  WHEN 'thiên nhiên – hang động'       THEN ARRAY['NATURE','ADVENTURE']::"DestinationInterest"[]
  WHEN 'di tích lịch sử – kiến trúc'   THEN ARRAY['CULTURE_HISTORY']::"DestinationInterest"[]
  WHEN 'làng du lịch – bản làng'       THEN ARRAY['CULTURE_HISTORY','ETHNIC_VILLAGES']::"DestinationInterest"[]
  WHEN 'chợ phiên'                     THEN ARRAY['CULTURE_HISTORY','ETHNIC_VILLAGES']::"DestinationInterest"[]
  WHEN 'văn hóa'                       THEN ARRAY['CULTURE_HISTORY']::"DestinationInterest"[]
  WHEN 'điểm trải nghiệm du lịch'      THEN ARRAY['ADVENTURE']::"DestinationInterest"[]
  ELSE ARRAY[]::"DestinationInterest"[]
END;

-- Backfill 2: per-destination review of the current catalogue (ids absent from a database are no-ops).
UPDATE "destination" AS d SET "interests" = v.interests::"DestinationInterest"[]
FROM (VALUES
  ('cmv7kc5eu0003209w9ggzpolq',            '{NATURE,CULTURE_HISTORY,ADVENTURE}'),         -- Cao nguyên đá Đồng Văn
  ('cmvgb1hht000107lh49mnzwtv',            '{NATURE,CULTURE_HISTORY,ADVENTURE}'),         -- Cao nguyên đá Đồng Văn
  ('cmv97lcrq0016z09ws0o74lqp',            '{NATURE,CULTURE_HISTORY,ADVENTURE}'),         -- Cao nguyên đá Đồng Văn
  ('hg-seed-cho-phien-meo-vac',            '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Chợ phiên Mèo Vạc
  ('hg-seed-cho-phien-dong-van',           '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Chợ phiên Đồng Văn
  ('cmvjbevrj000107l5pkc1kp4q',            '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Chợ tình Khâu Vai
  ('cmvanjc6p000f7w9wyuydna52',            '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Chợ tình Khâu Vai
  ('cmvklqp7c000108jvi06hb4wu',            '{NATURE,RELAXATION}'),                        -- Cổng trời Quản Bạ
  ('cmvku7fq4000108jss7z5wdil',            '{NATURE,CULTURE_HISTORY}'),                   -- Cột cờ Lũng Cú
  ('cmvhqavct000107l6hcnk5iux',            '{CULTURE_HISTORY}'),                          -- Di tích Căng Bắc Mê
  ('cmv9fcwo1000be89w3yxz3mqu',            '{CULTURE_HISTORY}'),                          -- Di tích lịch sử Căng Bắc Mê
  ('cmvl82s8j000108jkkharnlgv',            '{CULTURE_HISTORY}'),                          -- Dinh thự họ Vương
  ('hg-seed-doc-bac-sum',                  '{NATURE}'),                                   -- Dốc Bắc Sum
  ('hg-seed-doc-chin-khoanh',              '{NATURE}'),                                   -- Dốc Chín Khoanh
  ('hg-seed-doc-tham-ma',                  '{NATURE}'),                                   -- Dốc Thẩm Mã
  ('hg-seed-hang-lung-khuy',               '{NATURE,ADVENTURE}'),                         -- Hang Lùng Khúy
  ('hg-seed-lang-pho-cao',                 '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Làng Phố Cáo
  ('cmvkptfr5000107l55q80hi5g',            '{CULTURE_HISTORY,ETHNIC_VILLAGES,RELAXATION}'), -- Nặm Đăm
  ('hg-data02-thon-tha',                   '{CULTURE_HISTORY,ETHNIC_VILLAGES,RELAXATION}'), -- Thôn Tha
  ('cmvor08h1000207ldzmta1v09',            '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Làng dệt lanh Lùng Tám
  ('cmvhsmjbm000107jvtt9zzfju',            '{CULTURE_HISTORY,ETHNIC_VILLAGES,RELAXATION}'), -- Hạ Thành
  ('cmvjczq9j000108jphmm6mrri',            '{CULTURE_HISTORY,ETHNIC_VILLAGES,RELAXATION}'), -- Lô Lô Chải
  ('hg-seed-nui-cam',                      '{NATURE,ADVENTURE}'),                         -- Núi Cấm
  ('cmw588e041cd155bf3a51de77',            '{NATURE}'),                                   -- Núi Đôi Cô Tiên
  ('hg-seed-pho-bang',                     '{CULTURE_HISTORY,RELAXATION}'),               -- Phố cổ Phố Bảng
  ('cmvtbpn09000108l8y4t9luc2',            '{CULTURE_HISTORY,RELAXATION}'),               -- Phố cổ Đồng Văn
  ('cmvkqrffm000107lbz5et5fyl',            '{CULTURE_HISTORY,ETHNIC_VILLAGES,RELAXATION}'), -- Pả Vi Hạ
  ('cmvksuz4w000h08jwpl5fxr4z',            '{NATURE,ADVENTURE}'),                         -- Pả Vi Thượng
  ('hg-data02-ruong-bac-thang-ban-phung',  '{NATURE,RELAXATION}'),                        -- Ruộng bậc thang Bản Phùng
  ('cmvuho815000108l9pi6zc4zm',            '{NATURE,ETHNIC_VILLAGES,RELAXATION}'),        -- Ruộng bậc thang Hoàng Su Phì
  ('cmw588fcnc9d4d6220d5c499e',            '{NATURE,RELAXATION}'),                        -- Rừng thông Yên Minh
  ('cmvtdsbz1000108jumr696xmd',            '{NATURE,ADVENTURE}'),                         -- Sông Nho Quế
  ('cmw588h6i623ed27349209914',            '{CULTURE_HISTORY,ETHNIC_VILLAGES}'),          -- Sủng Là (Nhà của Pao)
  ('hg-seed-thac-du-gia',                  '{NATURE,RELAXATION}'),                        -- Thác Du Già
  ('cmw588gaq325631f0e9497dc0',            '{CULTURE_HISTORY,RELAXATION}'),               -- Thị trấn Mèo Vạc
  ('cmvsa4ob3000108l8upj3ccfu',            '{NATURE,ADVENTURE}'),                         -- Đèo Mã Pì Lèng
  ('cmvt6u44w000108l362px0r9x',            '{NATURE,ADVENTURE}'),                         -- Đỉnh Chiêu Lầu Thi
  ('cmx2na9ht0001ys9w8kv6a8m8',            '{NATURE,ADVENTURE}')                          -- Đỉnh Tây Côn Lĩnh
) AS v(id, interests)
WHERE d.id = v.id;

-- Derive the display label in canonical order, e.g. "thiên nhiên, khám phá".
UPDATE "destination" SET "category" = array_to_string(ARRAY(
  SELECT t.label
  FROM unnest(
    ARRAY['NATURE','CULTURE_HISTORY','ETHNIC_VILLAGES','ADVENTURE','RELAXATION']::"DestinationInterest"[],
    ARRAY['thiên nhiên','văn hóa - lịch sử','bản làng dân tộc','khám phá','thư giãn']
  ) WITH ORDINALITY AS t(value, label, position)
  WHERE t.value = ANY("interests")
  ORDER BY t.position
), ', ')
WHERE cardinality("interests") > 0;
