import type { TargetProvinceId } from "./transit-catalog-contract";

/**
 * Verified geospatial anchor metadata for the 6 target demo localities:
 * - Main coach pickup hubs / bus stations with coordinates (so any district/landmark resolves its nearest boarding point)
 * - Main railway stations with coordinates (matched against Wikipedia Thống Nhất mileage + crawled timetable)
 * - Frequent demo landmarks / universities / urban zones per locality
 * - Verified external search slugs (Vexere province ID + 12Go / Baolau city slugs)
 */

export type TransitPickupHub = {
  id: string;
  name: string;
  shortLabel: string;
  addressHint: string;
  latitude: number;
  longitude: number;
  /** Districts/areas that typically board here when matching by name. */
  servesAliases: readonly string[];
};

export type TransitRailStationMeta = {
  stationName: string;
  stationCode: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Rail line label (e.g. "Tuyến Bắc – Nam (Thống Nhất)" or "Tuyến Hà Nội – Hải Phòng"). */
  lineName: string;
  /** 12Go / Baolau city slug for pre-filled train search link-outs. */
  slug12Go: string;
  slugBaolau: string;
};

export type TransitProvinceMetadata = {
  provinceId: TargetProvinceId;
  provinceName: string;
  /** Center anchor & approximate metro/province radius (km) for coordinate-based resolution. */
  center: { latitude: number; longitude: number };
  radiusKm: number;
  /** Province & frequent demo landmark aliases (folded lowercase ASCII). */
  aliases: readonly string[];
  /** Verified Vexere province slug + numeric ID for pre-filled bus search links (null when direct bus is uncommon). */
  vexere: { slug: string; id: number } | null;
  /** 12Go & Baolau city slugs for pre-filled search links. */
  slug12Go: string;
  slugBaolau: string;
  /** True when direct coach service to TP Hà Giang operates regularly; false means route via Hà Nội hub. */
  hasDirectCoachToHaGiang: boolean;
  /** Main coach pickup hubs / bus stations inside this locality. */
  pickupHubs: readonly TransitPickupHub[];
  /** Main passenger railway station serving Hà Nội (null if no passenger rail station in province). */
  railStation: TransitRailStationMeta | null;
};

export const TRANSIT_PROVINCE_METADATA: readonly TransitProvinceMetadata[] = [
  {
    provinceId: "ha-noi",
    provinceName: "Hà Nội",
    center: { latitude: 21.0285, longitude: 105.8542 },
    radiusKm: 55,
    aliases: [
      "ha noi", "hanoi", "thu do", "ho guom", "hoan kiem", "pho co ha noi",
      "my dinh", "ben xe my dinh", "gia lam", "giap bat", "nuoc ngam", "yen nghia",
      "noi bai", "san bay noi bai", "kim anh", "bach khoa", "dai hoc bach khoa",
      "dai hoc quoc gia", "xuan thuy", "cau giay", "lang ha", "tay ho", "long bien",
      "ha dong", "thanh xuan", "dong da", "hai ba trung", "ba dinh", "hoang mai",
      "nam tu liem", "bac tu liem", "dong anh", "soc son", "son tay", "hoa lac",
      "times city", "royal city", "keangnam", "ocean park", "ecopark",
    ],
    vexere: { slug: "ha-noi", id: 124 },
    slug12Go: "hanoi",
    slugBaolau: "hanoi",
    hasDirectCoachToHaGiang: true,
    pickupHubs: [
      {
        id: "hn-my-dinh",
        name: "Bến xe Mỹ Đình / Văn phòng Nguyễn Hoàng",
        shortLabel: "BX Mỹ Đình",
        addressHint: "20 Phạm Hùng, Nam Từ Liêm, Hà Nội",
        latitude: 21.0284,
        longitude: 105.7785,
        servesAliases: ["nam tu liem", "bac tu liem", "cau giay", "thanh xuan", "hoai duc", "dan phuong", "son tay", "ba vi", "thach that", "quoc oai", "hoa lac"],
      },
      {
        id: "hn-pho-co",
        name: "Phố Cổ Hà Nội (Trần Quang Khải / Hoàn Kiếm)",
        shortLabel: "Phố Cổ (Trần Quang Khải)",
        addressHint: "Trần Quang Khải, Hoàn Kiếm, Hà Nội",
        latitude: 21.0315,
        longitude: 105.8568,
        servesAliases: ["hoan kiem", "ba dinh", "dong da", "hai ba trung", "tay ho", "ho guom", "bach khoa"],
      },
      {
        id: "hn-gia-lam",
        name: "Bến xe Gia Lâm",
        shortLabel: "BX Gia Lâm",
        addressHint: "9 Ngô Gia Khảm, Long Biên, Hà Nội",
        latitude: 21.0488,
        longitude: 105.8781,
        servesAliases: ["long bien", "gia lam", "ocean park"],
      },
      {
        id: "hn-giap-bat-nuoc-ngam",
        name: "Bến xe Giáp Bát / Nước Ngầm",
        shortLabel: "BX Giáp Bát / Nước Ngầm",
        addressHint: "Giải Phóng – Ngọc Hồi, Hoàng Mai, Hà Nội",
        latitude: 20.9746,
        longitude: 105.8414,
        servesAliases: ["hoang mai", "thanh tri", "thuong tin", "phu xuyen", "ung hoa", "my duc", "times city"],
      },
      {
        id: "hn-yen-nghia",
        name: "Bến xe Yên Nghĩa",
        shortLabel: "BX Yên Nghĩa",
        addressHint: "QL6, Yên Nghĩa, Hà Đông, Hà Nội",
        latitude: 20.9504,
        longitude: 105.7478,
        servesAliases: ["ha dong", "chuong my", "thanh oai"],
      },
      {
        id: "hn-noi-bai",
        name: "Ngã tư Nội Bài / Sân bay Nội Bài (Kim Anh)",
        shortLabel: "Ngã tư Nội Bài",
        addressHint: "Sóc Sơn, Hà Nội (điểm đón dọc cao tốc)",
        latitude: 21.2187,
        longitude: 105.8042,
        servesAliases: ["soc son", "dong anh", "me linh", "noi bai", "kim anh"],
      },
    ],
    railStation: {
      stationName: "Ga Hà Nội",
      stationCode: "HNO",
      address: "120 Lê Duẩn, Hoàn Kiếm, Hà Nội",
      latitude: 21.0245,
      longitude: 105.8412,
      lineName: "Trung tâm Đường sắt Bắc – Nam",
      slug12Go: "hanoi",
      slugBaolau: "hanoi",
    },
  },
  {
    provinceId: "hai-phong",
    provinceName: "Hải Phòng",
    center: { latitude: 20.8449, longitude: 106.6881 },
    radiusKm: 45,
    aliases: [
      "hai phong", "haiphong", "cat bi", "san bay cat bi", "cat ba", "dao cat ba",
      "do son", "vinh niem", "thuong ly", "cau rao", "niem nghia", "thuy nguyen",
      "hong bang", "ngo quyen", "le chan", "hai an", "kien an", "duong kinh",
      "an duong", "an lao", "kien thuy", "tien lang", "vinh bao", "cat hai",
      "nha hat lon hai phong", "dai hoc hang hai",
    ],
    vexere: { slug: "hai-phong", id: 127 },
    slug12Go: "hai-phong",
    slugBaolau: "hai-phong",
    hasDirectCoachToHaGiang: true,
    pickupHubs: [
      {
        id: "hp-vinh-niem",
        name: "Bến xe Vĩnh Niệm (342 Bùi Viện)",
        shortLabel: "BX Vĩnh Niệm",
        addressHint: "Bùi Viện, Lê Chân, Hải Phòng",
        latitude: 20.8226,
        longitude: 106.6788,
        servesAliases: ["le chan", "ngo quyen", "hai an", "kien an", "duong kinh", "do son", "cat bi"],
      },
      {
        id: "hp-thuong-ly",
        name: "Bến xe Thượng Lý",
        shortLabel: "BX Thượng Lý",
        addressHint: "52 Đường Hà Nội, Hồng Bàng, Hải Phòng",
        latitude: 20.8655,
        longitude: 106.6524,
        servesAliases: ["hong bang", "an duong", "thuy nguyen", "an lao"],
      },
      {
        id: "hp-cau-rao",
        name: "Khu vực Cầu Rào / Bến xe Cầu Rào",
        shortLabel: "Cầu Rào",
        addressHint: "Lạch Tray – Ngô Quyền / Dương Kinh, Hải Phòng",
        latitude: 20.8312,
        longitude: 106.6974,
        servesAliases: ["ngo quyen", "hai an", "duong kinh", "cat hai", "cat ba"],
      },
      {
        id: "hp-kien-thuy-tien-lang",
        name: "Bến xe Kiến Thụy / Tiên Lãng",
        shortLabel: "BX Kiến Thụy / Tiên Lãng",
        addressHint: "Huyện Kiến Thụy & Tiên Lãng, Hải Phòng",
        latitude: 20.7478,
        longitude: 106.6632,
        servesAliases: ["kien thuy", "tien lang", "vinh bao"],
      },
    ],
    railStation: {
      stationName: "Ga Hải Phòng",
      stationCode: "HPH",
      address: "75 Lương Khánh Thiện, Ngô Quyền, Hải Phòng",
      latitude: 20.8551,
      longitude: 106.6869,
      lineName: "Tuyến Hà Nội – Hải Phòng",
      slug12Go: "hai-phong",
      slugBaolau: "hai-phong",
    },
  },
  {
    provinceId: "thai-binh",
    provinceName: "Thái Bình",
    center: { latitude: 20.4463, longitude: 106.3366 },
    radiusKm: 35,
    aliases: [
      "thai binh", "tp thai binh", "ben xe thai binh", "kien xuong", "thai thuy",
      "tien hai", "dong hung", "hung ha", "quynh phu", "vu thu",
      "chua keo", "bien dong chau", "bien con vanh", "dai hoc y duoc thai binh",
    ],
    vexere: { slug: "thai-binh", id: 154 },
    slug12Go: "thai-binh",
    slugBaolau: "thai-binh",
    hasDirectCoachToHaGiang: true,
    pickupHubs: [
      {
        id: "tb-trung-tam",
        name: "Bến xe Khách Thái Bình",
        shortLabel: "BX Thái Bình",
        addressHint: "Đường Tỉnh Lộ 223 / Lý Bôn, TP Thái Bình",
        latitude: 20.4535,
        longitude: 106.3324,
        servesAliases: ["tp thai binh", "thanh pho thai binh", "vu thu", "kien xuong", "tien hai"],
      },
      {
        id: "tb-dong-hung",
        name: "Ngã tư Gia Lễ / Thị trấn Đông Hưng (QL10)",
        shortLabel: "Đông Hưng (QL10)",
        addressHint: "QL10, Đông Hưng, Thái Bình (điểm đón dọc tuyến)",
        latitude: 20.5446,
        longitude: 106.3519,
        servesAliases: ["dong hung", "hung ha", "quynh phu", "thai thuy"],
      },
    ],
    railStation: null,
  },
  {
    provinceId: "nghe-an",
    provinceName: "Nghệ An",
    center: { latitude: 18.6796, longitude: 105.6813 },
    radiusKm: 120,
    aliases: [
      "nghe an", "vinh", "tp vinh", "ga vinh", "ben xe bac vinh", "ben xe vinh",
      "cua lo", "bien cua lo", "nam dan", "kim lien", "dien chau", "quynh luu",
      "hoang mai nghe an", "thai hoa", "nghi loc", "hung nguyen", "yen thanh",
      "do luong", "thanh chuong", "tan ky", "nghia dan", "anh son", "con cuong",
      "quy hop", "quy chau", "que phong", "tuong duong", "ky son",
      "san bay vinh", "dai hoc vinh",
    ],
    vexere: { slug: "nghe-an", id: 141 },
    slug12Go: "vinh",
    slugBaolau: "vinh",
    hasDirectCoachToHaGiang: true,
    pickupHubs: [
      {
        id: "na-bac-vinh",
        name: "Bến xe Bắc Vinh (Đường Thăng Long)",
        shortLabel: "BX Bắc Vinh",
        addressHint: "Đường Thăng Long, Nghi Kim, TP Vinh, Nghệ An",
        latitude: 18.7254,
        longitude: 105.6761,
        servesAliases: ["vinh", "cua lo", "nghi loc", "hung nguyen", "nam dan", "thanh chuong", "do luong"],
      },
      {
        id: "na-dien-chau",
        name: "Ngã ba Diễn Châu (QL1A)",
        shortLabel: "Diễn Châu (QL1A)",
        addressHint: "Thị trấn Diễn Châu, Nghệ An (điểm đón dọc QL1A)",
        latitude: 18.9776,
        longitude: 105.5992,
        servesAliases: ["dien chau", "yen thanh", "tan ky", "anh son", "con cuong"],
      },
      {
        id: "na-quynh-luu-hoang-mai",
        name: "Thị trấn Cầu Giát / TX Hoàng Mai (QL1A)",
        shortLabel: "Quỳnh Lưu / Hoàng Mai",
        addressHint: "QL1A, Quỳnh Lưu – Hoàng Mai, Nghệ An",
        latitude: 19.1704,
        longitude: 105.6416,
        servesAliases: ["quynh luu", "hoang mai", "thai hoa", "nghia dan", "quy hop", "quy chau", "que phong"],
      },
    ],
    railStation: {
      stationName: "Ga Vinh",
      stationCode: "VIN",
      address: "Số 1 Lê Ninh, phường Quán Bàu, TP Vinh, Nghệ An",
      latitude: 18.6852,
      longitude: 105.6746,
      lineName: "Tuyến Bắc – Nam (Thống Nhất)",
      slug12Go: "vinh",
      slugBaolau: "vinh",
    },
  },
  {
    provinceId: "da-nang",
    provinceName: "Đà Nẵng",
    center: { latitude: 16.0544, longitude: 108.2022 },
    radiusKm: 40,
    aliases: [
      "da nang", "danang", "san bay da nang", "ga da nang", "hai chau", "thanh khe",
      "son tra", "ngu hanh son", "lien chieu", "cam le", "hoa vang", "hoang sa",
      "cau rong", "my khe", "bien my khe", "ba na", "ba na hills", "dai hoc bach khoa da nang",
    ],
    vexere: { slug: "da-nang", id: 115 },
    slug12Go: "da-nang",
    slugBaolau: "da-nang",
    hasDirectCoachToHaGiang: false,
    pickupHubs: [
      {
        id: "dn-ben-xe-trung-tam",
        name: "Bến xe Trung tâm Đà Nẵng",
        shortLabel: "BX Trung tâm Đà Nẵng",
        addressHint: "Tôn Đức Thắng, Liên Chiểu / Cẩm Lệ, Đà Nẵng",
        latitude: 16.0574,
        longitude: 108.1695,
        servesAliases: ["lien chieu", "cam le", "thanh khe", "hoa vang", "hai chau", "son tra", "ngu hanh son"],
      },
    ],
    railStation: {
      stationName: "Ga Đà Nẵng",
      stationCode: "DNA",
      address: "791 Hải Phòng, Thanh Khê, Đà Nẵng",
      latitude: 16.0719,
      longitude: 108.2131,
      lineName: "Tuyến Bắc – Nam (Thống Nhất)",
      slug12Go: "da-nang",
      slugBaolau: "da-nang",
    },
  },
  {
    provinceId: "ho-chi-minh",
    provinceName: "TP. Hồ Chí Minh",
    center: { latitude: 10.7769, longitude: 106.7009 },
    radiusKm: 55,
    aliases: [
      "ho chi minh", "tp ho chi minh", "tphcm", "hcm", "sai gon", "saigon",
      "tan son nhat", "san bay tan son nhat", "ga sai gon", "ben thanh",
      "thu duc", "tp thu duc", "thao dien", "quan 1", "quan 3", "quan 4", "quan 5",
      "quan 6", "quan 7", "quan 8", "quan 10", "quan 11", "quan 12",
      "binh thanh", "go vap", "phu nhuan", "tan binh", "tan phu", "binh tan",
      "binh chanh", "hoc mon", "cu chi", "nha be", "can gio",
      "landmark 81", "phu my hung", "ben xe mien dong", "ben xe an suong",
    ],
    vexere: { slug: "ho-chi-minh", id: 129 },
    slug12Go: "ho-chi-minh",
    slugBaolau: "ho-chi-minh",
    hasDirectCoachToHaGiang: false,
    pickupHubs: [
      {
        id: "hcm-mien-dong-moi",
        name: "Bến xe Miền Đông mới (TP Thủ Đức)",
        shortLabel: "BX Miền Đông mới",
        addressHint: "501 Hoàng Hữu Nam, TP Thủ Đức, TP.HCM",
        latitude: 10.8794,
        longitude: 106.8141,
        servesAliases: ["thu duc", "binh thanh", "quan 1", "quan 7", "nha be", "can gio"],
      },
      {
        id: "hcm-an-suong",
        name: "Bến xe An Sương",
        shortLabel: "BX An Sương",
        addressHint: "QL22, Hóc Môn / Quận 12, TP.HCM",
        latitude: 10.8444,
        longitude: 106.6134,
        servesAliases: ["quan 12", "hoc mon", "cu chi", "tan binh", "tan phu", "go vap", "binh tan", "binh chanh"],
      },
    ],
    railStation: {
      stationName: "Ga Sài Gòn",
      stationCode: "SGO",
      address: "01 Nguyễn Thông, Quận 3, TP. Hồ Chí Minh",
      latitude: 10.7824,
      longitude: 106.6774,
      lineName: "Tuyến Bắc – Nam (Thống Nhất)",
      slug12Go: "ho-chi-minh",
      slugBaolau: "ho-chi-minh",
    },
  },
];
