import { createHash } from "node:crypto";
import type { Prisma } from "@KLTN/db";
import { AppError } from "@/server/http/app-error";
import { requireActor } from "@/server/authorization/guard";
import type { DestinationImageProvider } from "../destination/cloudinary-provider";
import type { ImageIntent } from "../destination/destination-media-contract";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";

/** Cloudinary folder for images uploaded from the Admin culture form. */
export const CULTURE_IMAGE_FOLDER = "KLTN/culture";
const CULTURE_UPLOAD_URL = /^https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/(?:v\d+\/)?KLTN\/culture\/[a-f0-9]{40}\.(?:jpg|jpeg|png|webp|avif)$/u;

/**
 * Same rule as destination images (owner decision 2026-12-01): a culture image is public when its website rights are
 * approved, or when an Admin uploaded it through this app (our Cloudinary culture folder) and nobody rejected it.
 * A pasted third-party URL therefore needs approved rights before it shows.
 */
export const cultureMediaWhere = {
  OR: [
    { websiteRights: "APPROVED" },
    { websiteRights: "UNKNOWN", url: { startsWith: "https://res.cloudinary.com/", contains: `/${CULTURE_IMAGE_FOLDER}/` } },
  ],
} satisfies Prisma.ContentMediaWhereInput;

export function isCultureMediaUsable(media: { url: string; websiteRights: string }): boolean {
  if (!publicHttpsUrl.safeParse(media.url).success) return false;
  if (media.websiteRights === "APPROVED") return true;
  return media.websiteRights === "UNKNOWN" && CULTURE_UPLOAD_URL.test(media.url);
}

export type UploadedCultureImage = { url: string; width: number; height: number };

/**
 * Admin-only upload of one image to the culture folder. The public id is the file's SHA-256, so sending the same file
 * again returns the same asset instead of a duplicate. The form adds the returned URL to the article's images and saves
 * it with the rest of the form.
 */
export async function uploadCultureImage(
  headers: Headers,
  bytes: Buffer,
  deps: Parameters<typeof requireActor>[1],
  provider: DestinationImageProvider,
): Promise<UploadedCultureImage> {
  const actor = await requireActor(headers, deps, "admin");
  const format = await provider.inspect(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const name = sha256.slice(0, 40);
  const mode = await provider.folderMode();
  const intent = {
    name: `${name}.${format}`, size: bytes.length, mime: `image/${format === "jpg" ? "jpeg" : format}`, sha256,
    actorId: actor.id, destinationId: "culture", intentKey: name, cloud: provider.cloud,
    folder: CULTURE_IMAGE_FOLDER, mode, publicId: `${CULTURE_IMAGE_FOLDER}/${name}`, expiresAt: Date.now() + 600_000,
  } as ImageIntent;
  const asset = (await provider.find(intent)) ?? (await provider.upload(intent, bytes));
  if (!asset?.secure_url || !CULTURE_UPLOAD_URL.test(asset.secure_url)) {
    throw new AppError("IMAGE_UPLOAD_FAILED", "Không tải được ảnh lên kho ảnh. Thử lại sau.", 502);
  }
  return { url: asset.secure_url, width: asset.width, height: asset.height };
}
