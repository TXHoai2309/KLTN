import { z } from "zod";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";

/**
 * Canonical 10 Hà Giang lodging & dining clusters (ADR-69):
 * Covers 34/34 real VISIBLE catalog destinations in the database, with sub-area coordinate
 * anchors so homestays and eateries resolve accurately within 10 km (15 km fallback for remote peaks).
 */
export const HA_GIANG_CLUSTER_IDS = [
  "tp-ha-giang",
  "quan-ba",
  "yen-minh",
  "sung-la-pho-bang",
  "dong-van",
  "lung-cu",
  "meo-vac",
  "du-gia",
  "hoang-su-phi",
  "bac-me",
] as const;

export type HaGiangClusterId = (typeof HA_GIANG_CLUSTER_IDS)[number];
export const haGiangClusterIdSchema = z.enum(HA_GIANG_CLUSTER_IDS);

export type HaGiangSubAreaAnchor = {
  clusterId: HaGiangClusterId;
  label: string;
  latitude: number;
  longitude: number;
  keywords: readonly string[];
};

export type HaGiangClusterMetadata = {
  id: HaGiangClusterId;
  name: string;
  shortLabel: string;
  latitude: number;
  longitude: number;
  keywords: readonly string[];
  subAreas: readonly HaGiangSubAreaAnchor[];
};

export const HA_GIANG_CLUSTERS: readonly HaGiangClusterMetadata[] = [
  {
    id: "tp-ha-giang",
    name: "TP Hà Giang",
    shortLabel: "TP Hà Giang · Thôn Tha · Cao Bồ",
    latitude: 22.8233,
    longitude: 104.9836,
    keywords: [
      "tp ha giang",
      "thanh pho ha giang",
      "phuong ha giang",
      "phuong tran phu",
      "phuong nguyen trai",
      "phuong minh khai",
      "phuong ngoc ha",
      "phuong quang trung",
      "phuong phuong thien",
      "phuong phuong do",
      "quang trung ha giang",
      "song lo",
    ],
    subAreas: [
      { clusterId: "tp-ha-giang", label: "Thôn Tha", latitude: 22.8342, longitude: 104.9474, keywords: ["thon tha", "ban tha"] },
      { clusterId: "tp-ha-giang", label: "Hạ Thành", latitude: 22.845, longitude: 104.9406, keywords: ["ha thanh", "phuong do"] },
      { clusterId: "tp-ha-giang", label: "Bản Tùy / Ngọc Đường", latitude: 22.852, longitude: 105.002, keywords: ["ban tuy", "ngoc duong", "me thuong"] },
      { clusterId: "tp-ha-giang", label: "Cao Bồ / Phương Tiến", latitude: 22.796, longitude: 104.885, keywords: ["cao bo", "phuong tien", "vi xuyen", "tay con linh"] },
    ],
  },
  {
    id: "quan-ba",
    name: "Quản Bạ",
    shortLabel: "Quản Bạ · Nặm Đăm · Tráng Kìm",
    latitude: 23.0703,
    longitude: 104.9798,
    keywords: ["quan ba", "tam son", "quyet tien", "dong ha", "lung tam", "bac sum"],
    subAreas: [
      { clusterId: "quan-ba", label: "Nặm Đăm", latitude: 23.0476, longitude: 105.0117, keywords: ["nam dam", "nam dam quan ba"] },
      { clusterId: "quan-ba", label: "Tráng Kìm / Đông Hà", latitude: 23.0588, longitude: 105.0432, keywords: ["trang kim", "dong ha", "hmong village", "h'mong village"] },
      { clusterId: "quan-ba", label: "Lùng Tám", latitude: 23.0444, longitude: 105.0674, keywords: ["lung tam"] },
    ],
  },
  {
    id: "yen-minh",
    name: "Yên Minh",
    shortLabel: "Yên Minh · Rừng thông",
    latitude: 23.1175,
    longitude: 105.1425,
    keywords: ["yen minh", "rung thong yen minh", "lao va chai", "na khe", "bach dich"],
    subAreas: [
      { clusterId: "yen-minh", label: "TT Yên Minh", latitude: 23.1175, longitude: 105.1425, keywords: ["thi tran yen minh", "rung thong yen minh"] },
    ],
  },
  {
    id: "sung-la-pho-bang",
    name: "Sủng Là · Phố Bảng · Sà Phìn",
    shortLabel: "Sủng Là · Phố Bảng · Sà Phìn",
    latitude: 23.235,
    longitude: 105.215,
    keywords: ["sung la", "pho bang", "sa phin", "pho cao", "lao xa", "nha cua pao", "dinh ho vuong", "tham ma", "chin khoanh"],
    subAreas: [
      { clusterId: "sung-la-pho-bang", label: "Sủng Là / Lũng Cẩm", latitude: 23.2271, longitude: 105.2024, keywords: ["sung la", "lung cam", "nha cua pao", "lao xa"] },
      { clusterId: "sung-la-pho-bang", label: "Phố Bảng", latitude: 23.2541, longitude: 105.1835, keywords: ["pho bang", "pho cao"] },
      { clusterId: "sung-la-pho-bang", label: "Sà Phìn", latitude: 23.2563, longitude: 105.2621, keywords: ["sa phin", "nha vuong", "dinh thu ho vuong"] },
    ],
  },
  {
    id: "dong-van",
    name: "Đồng Văn",
    shortLabel: "Phố cổ Đồng Văn",
    latitude: 23.2783,
    longitude: 105.3614,
    keywords: ["dong van", "pho co dong van", "don cao", "duong 19/5", "duong 3/2 dong van", "ma le"],
    subAreas: [
      { clusterId: "dong-van", label: "Phố cổ Đồng Văn", latitude: 23.2783, longitude: 105.3614, keywords: ["pho co", "thi tran dong van", "don cao"] },
      { clusterId: "dong-van", label: "Má Lé", latitude: 23.318, longitude: 105.329, keywords: ["ma le"] },
    ],
  },
  {
    id: "lung-cu",
    name: "Lũng Cú",
    shortLabel: "Lô Lô Chải · Lũng Cú",
    latitude: 23.3622,
    longitude: 105.3127,
    keywords: ["lung cu", "lo lo chai", "lolo chai", "cot co lung cu", "then pa", "cuc bac"],
    subAreas: [
      { clusterId: "lung-cu", label: "Lô Lô Chải", latitude: 23.3622, longitude: 105.3127, keywords: ["lo lo chai", "lolo", "then pa", "lung cu", "cuc bac"] },
    ],
  },
  {
    id: "meo-vac",
    name: "Mèo Vạc",
    shortLabel: "Mèo Vạc · Pả Vi · Khâu Vai",
    latitude: 23.1638,
    longitude: 105.4091,
    keywords: ["meo vac", "pa vi", "ma pi leng", "nho que", "khau vai", "sang pua", "chung pa"],
    subAreas: [
      { clusterId: "meo-vac", label: "Làng văn hóa Pả Vi", latitude: 23.2058, longitude: 105.4154, keywords: ["pa vi", "pa vi ha", "pa vi thuong", "clay house", "clayhouse"] },
      { clusterId: "meo-vac", label: "Khâu Vai", latitude: 23.0938, longitude: 105.4921, keywords: ["khau vai"] },
      { clusterId: "meo-vac", label: "TT Mèo Vạc", latitude: 23.1638, longitude: 105.4091, keywords: ["thi tran meo vac", "sang pua", "ma pi leng", "meo vac panorama"] },
    ],
  },
  {
    id: "du-gia",
    name: "Du Già",
    shortLabel: "Bản Du Già · Thác Du Già",
    latitude: 22.9303,
    longitude: 105.2232,
    keywords: ["du gia", "thac du gia", "coc pang", "lang cac", "muong tra"],
    subAreas: [
      { clusterId: "du-gia", label: "Bản Du Già", latitude: 22.9303, longitude: 105.2232, keywords: ["du gia", "coc pang", "muong tra"] },
    ],
  },
  {
    id: "hoang-su-phi",
    name: "Hoàng Su Phì",
    shortLabel: "Hoàng Su Phì · Bản Phùng · Thông Nguyên",
    latitude: 22.7436,
    longitude: 104.6775,
    keywords: ["hoang su phi", "vinh quang", "thong nguyen", "nam hong", "ban phung", "ho thau", "chieu lau thi", "ban luoc", "san sa ho"],
    subAreas: [
      { clusterId: "hoang-su-phi", label: "Bản Phùng", latitude: 22.7879, longitude: 104.5851, keywords: ["ban phung"] },
      { clusterId: "hoang-su-phi", label: "Thông Nguyên / Nậm Hồng", latitude: 22.695, longitude: 104.702, keywords: ["thong nguyen", "nam hong", "lang giang", "panhou", "hoang su phi lodge"] },
      { clusterId: "hoang-su-phi", label: "Hồ Thầu / Chiêu Lầu Thi", latitude: 22.668, longitude: 104.622, keywords: ["ho thau", "chieu lau thi"] },
    ],
  },
  {
    id: "bac-me",
    name: "Bắc Mê",
    shortLabel: "Bắc Mê · Yên Phú",
    latitude: 22.7536,
    longitude: 105.2877,
    keywords: ["bac me", "yen phu", "cang bac me", "song gam"],
    subAreas: [
      { clusterId: "bac-me", label: "TT Yên Phú / Bắc Mê", latitude: 22.7536, longitude: 105.2877, keywords: ["bac me", "yen phu"] },
    ],
  },
];

export const CLUSTER_BY_ID = new Map<HaGiangClusterId, HaGiangClusterMetadata>(
  HA_GIANG_CLUSTERS.map(c => [c.id, c]),
);

function hasWholeClusterPhrase(foldedText: string, keyword: string): boolean {
  if (!foldedText || !keyword) return false;
  const normHay = ` ${foldedText.replace(/[^a-z0-9]+/gu, " ").trim()} `;
  const normKw = keyword.replace(/[^a-z0-9]+/gu, " ").trim();
  if (!normKw) return false;
  return normHay.includes(` ${normKw} `);
}

/**
 * Matches an explicit Hà Giang cluster / sub-area keyword using whole-word phrase boundaries
 * (so e.g. "yen phu" NEVER falsely matches inside "chuyen phuc vu"). Returns null when no keyword matches.
 */
export function matchClusterInText(
  text: string,
  explicitCoords?: { latitude: number; longitude: number } | null,
): { clusterId: HaGiangClusterId; clusterName: string; latitude: number; longitude: number } | null {
  const folded = foldVietnamese(text);
  if (!folded) return null;

  // 1. Most specific sub-area keyword first (check sub-districts like Lũng Cú & Sủng Là BEFORE parent Đồng Văn)
  const orderedForSubMatch = [
    ...HA_GIANG_CLUSTERS.filter(c => c.id !== "dong-van" && c.id !== "tp-ha-giang"),
    ...HA_GIANG_CLUSTERS.filter(c => c.id === "dong-van" || c.id === "tp-ha-giang"),
  ];
  for (const cluster of orderedForSubMatch) {
    for (const sub of cluster.subAreas) {
      if (sub.keywords.some(kw => hasWholeClusterPhrase(folded, kw))) {
        return {
          clusterId: cluster.id,
          clusterName: cluster.name,
          latitude: explicitCoords?.latitude ?? sub.latitude,
          longitude: explicitCoords?.longitude ?? sub.longitude,
        };
      }
    }
  }

  // 2. Cluster-level keyword match (prioritize specific sub-districts, then Đồng Văn, then explicit TP Hà Giang wards/city)
  for (const cluster of orderedForSubMatch) {
    if (cluster.keywords.some(kw => hasWholeClusterPhrase(folded, kw))) {
      return {
        clusterId: cluster.id,
        clusterName: cluster.name,
        latitude: explicitCoords?.latitude ?? cluster.latitude,
        longitude: explicitCoords?.longitude ?? cluster.longitude,
      };
    }
  }

  return null;
}

/**
 * Resolves a homestay/eatery text snippet (name + address + context) to the most specific
 * Hà Giang cluster and sub-area coordinate anchor (or falls back to `defaultClusterId`).
 */
export function resolveClusterAndCoords(
  text: string,
  defaultClusterId: HaGiangClusterId,
  explicitCoords?: { latitude: number; longitude: number } | null,
): { clusterId: HaGiangClusterId; clusterName: string; latitude: number; longitude: number } {
  const matched = matchClusterInText(text, explicitCoords);
  if (matched) return matched;

  const fallback = CLUSTER_BY_ID.get(defaultClusterId) ?? HA_GIANG_CLUSTERS[0]!;
  return {
    clusterId: fallback.id,
    clusterName: fallback.name,
    latitude: explicitCoords?.latitude ?? fallback.latitude,
    longitude: explicitCoords?.longitude ?? fallback.longitude,
  };
}
