import { z } from "zod";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";

/** Ticket 18 (ADR-61 §3): admin-reviewed service directory. Client-safe. Links must be public HTTPS (checked again on the server). */
export const SERVICE_KINDS = ["BUS_OPERATOR", "CAR_SELF_DRIVE", "CAR_WITH_DRIVER", "MOTORBIKE_RENTAL", "BOAT", "LIMOUSINE"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const SERVICE_KIND_LABELS: Record<ServiceKind, string> = {
  BUS_OPERATOR: "Nhà xe", CAR_SELF_DRIVE: "Thuê ô tô tự lái", CAR_WITH_DRIVER: "Thuê xe có tài xế",
  MOTORBIKE_RENTAL: "Thuê xe máy", BOAT: "Thuyền", LIMOUSINE: "Limousine",
};

const text = (max: number) => z.string().trim().max(max).transform(v => v || null).nullable();
export const serviceEntryInputSchema = z.object({
  kind: z.enum(SERVICE_KINDS),
  name: z.string().trim().min(2, "Cần tên dịch vụ.").max(200),
  area: z.string().trim().min(2, "Cần khu vực.").max(100),
  url: publicHttpsUrl.nullable(),
  phone: text(40).refine(v => v === null || /^[+\d][\d .-]{5,38}$/u.test(v), "Số điện thoại không hợp lệ."),
  schedule: text(500),
  vehicleType: text(200),
  priceNote: text(300),
  pickupPoint: text(300),
  pickupLatitude: z.number().min(-90).max(90).nullable(),
  pickupLongitude: z.number().min(-180).max(180).nullable(),
  verifiedOn: z.iso.date(),
  visibility: z.enum(["VISIBLE", "HIDDEN"]),
}).strict().refine(v => (v.pickupLatitude === null) === (v.pickupLongitude === null), { message: "Tọa độ điểm đón cần đủ cả vĩ độ và kinh độ.", path: ["pickupLatitude"] });
export type ServiceEntryInput = z.infer<typeof serviceEntryInputSchema>;

export const serviceEntryDtoSchema = z.object({
  id: z.string(),
  kind: z.enum(SERVICE_KINDS), name: z.string(), area: z.string(), url: z.string().nullable(), phone: z.string().nullable(),
  schedule: z.string().nullable(), vehicleType: z.string().nullable(), priceNote: z.string().nullable(), pickupPoint: z.string().nullable(),
  pickupLatitude: z.number().nullable(), pickupLongitude: z.number().nullable(), verifiedOn: z.string(), visibility: z.enum(["VISIBLE", "HIDDEN"]),
  updatedAt: z.string(),
}).strict();
export type ServiceEntryDto = z.infer<typeof serviceEntryDtoSchema>;
