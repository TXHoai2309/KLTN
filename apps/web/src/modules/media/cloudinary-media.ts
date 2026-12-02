import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";
import { AppError } from "@/server/http/app-error";
import { effectiveCloudinaryConfiguration } from "../destination/cloudinary-provider";

export const MAX_SCOPED_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB — safely below Vercel 4.5 MB function body limit
export const MAX_VOICE_DURATION_SECONDS = 120; // 2 minutes

export const ALLOWED_IMAGE_FORMATS = ["jpeg", "jpg", "png", "webp"] as const;
export const ALLOWED_VOICE_MIMES = [
  "audio/webm",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/mpeg",
  "audio/ogg",
  "video/webm",
] as const;

export type MediaFolderPrefix =
  | "KLTN/safety-alerts"
  | "KLTN/companion-sos"
  | "KLTN/companion-chat/images"
  | "KLTN/companion-chat/voice";

export type UploadedImageAsset = {
  url: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
};

export type UploadedVoiceAsset = {
  url: string;
  mimeType: string;
  byteSize: number;
  durationSeconds: number;
};

export interface ScopedMediaProvider {
  uploadImage(folder: Exclude<MediaFolderPrefix, "KLTN/companion-chat/voice">, bytes: Buffer, scopeTag?: string): Promise<UploadedImageAsset>;
  uploadVoice(folder: "KLTN/companion-chat/voice", bytes: Buffer, declaredMime: string, declaredDurationSeconds?: number, scopeTag?: string): Promise<UploadedVoiceAsset>;
}

const CLOUDINARY_PREFIX_URL_RE = /^https:\/\/res\.cloudinary\.com\/[\w-]+\/(?:image|video)\/upload\/.+$/u;

export function isScopedCloudinaryUrl(url: string, folder: MediaFolderPrefix, scopeTag?: string): boolean {
  if (!CLOUDINARY_PREFIX_URL_RE.test(url)) return false;
  const expectedPath = scopeTag ? `/${folder}/${scopeTag}/` : `/${folder}/`;
  return url.includes(expectedPath);
}

export async function inspectScopedImage(bytes: Buffer): Promise<{ format: "jpeg" | "png" | "webp"; width: number; height: number }> {
  if (!bytes.length || bytes.length > MAX_SCOPED_MEDIA_BYTES) {
    throw new AppError("MEDIA_TOO_LARGE", "Ảnh phải có dung lượng tối đa 4 MB.", 413);
  }
  try {
    const img = sharp(bytes, { limitInputPixels: 25_000_000, failOn: "warning", animated: false });
    const meta = await img.metadata();
    const format = meta.format;
    if ((format !== "jpeg" && format !== "png" && format !== "webp") || (meta.pages ?? 1) > 1) {
      throw new Error("format");
    }
    await img.resize(1, 1).toBuffer();
    return { format, width: meta.width ?? 0, height: meta.height ?? 0 };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("INVALID_IMAGE", "Chỉ chấp nhận ảnh JPG, PNG hoặc WebP hợp lệ (tối đa 4 MB).", 400);
  }
}

export function normalizeVoiceMime(rawMime: string): string {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  return base;
}

export function inspectScopedVoice(bytes: Buffer, rawMime: string, declaredDurationSeconds?: number): { mimeType: string; durationSeconds: number } {
  if (!bytes.length || bytes.length > MAX_SCOPED_MEDIA_BYTES) {
    throw new AppError("MEDIA_TOO_LARGE", "Tin nhắn thoại phải có dung lượng tối đa 4 MB.", 413);
  }
  const mime = normalizeVoiceMime(rawMime);
  if (!ALLOWED_VOICE_MIMES.includes(mime as (typeof ALLOWED_VOICE_MIMES)[number])) {
    throw new AppError("INVALID_VOICE_MEDIA", "Định dạng âm thanh không được hỗ trợ. Dùng WebM, MP4/M4A, MP3 hoặc OGG.", 400);
  }
  // Basic magic-byte sanity check so plain text/HTML cannot masquerade as audio.
  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  const b2 = bytes[2] ?? 0;
  const b3 = bytes[3] ?? 0;
  const isEbml = b0 === 0x1a && b1 === 0x45 && b2 === 0xdf && b3 === 0xa3; // WebM/MKV
  const isOgg = b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53; // OggS
  const isId3OrMp3 = (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) || (b0 === 0xff && (b1 & 0xe0) === 0xe0);
  const isFtyp = bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70; // MP4/M4A
  if (!isEbml && !isOgg && !isId3OrMp3 && !isFtyp) {
    throw new AppError("INVALID_VOICE_MEDIA", "Tệp âm thanh không hợp lệ.", 400);
  }
  const duration = typeof declaredDurationSeconds === "number" && Number.isFinite(declaredDurationSeconds)
    ? Math.max(1, Math.round(declaredDurationSeconds))
    : 1;
  if (duration > MAX_VOICE_DURATION_SECONDS) {
    throw new AppError("VOICE_TOO_LONG", "Tin nhắn thoại tối đa 2 phút (120 giây).", 400);
  }
  return { mimeType: mime === "video/webm" ? "audio/webm" : mime, durationSeconds: duration };
}

export async function createRuntimeScopedMediaProvider(): Promise<ScopedMediaProvider> {
  const config = await effectiveCloudinaryConfiguration();
  if (!config) {
    throw new AppError("MEDIA_UPLOAD_NOT_CONFIGURED", "Chưa cấu hình dịch vụ lưu trữ Cloudinary.", 503);
  }
  const options = config.options;

  return {
    async uploadImage(folder, bytes, scopeTag) {
      const inspected = await inspectScopedImage(bytes);
      const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
      const nonce = randomBytes(4).toString("hex");
      const targetFolder = scopeTag ? `${folder}/${scopeTag}` : folder;
      const publicId = `${targetFolder}/${hash}_${nonce}`;

      const result = await new Promise<{ secure_url?: string; width?: number; height?: number; bytes?: number }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            ...options,
            resource_type: "image",
            type: "upload",
            public_id: publicId,
            overwrite: false,
            unique_filename: false,
            use_filename: false,
            allowed_formats: ["jpg", "jpeg", "png", "webp"],
          },
          (error, asset) => (error ? reject(error) : resolve((asset ?? {}) as { secure_url?: string; width?: number; height?: number; bytes?: number })),
        );
        stream.on("error", reject);
        stream.end(bytes);
      }).catch(() => {
        throw new AppError("MEDIA_UPLOAD_FAILED", "Không tải được ảnh lên Cloudinary. Vui lòng thử lại.", 502);
      });

      if (!result.secure_url || !isScopedCloudinaryUrl(result.secure_url, folder, scopeTag)) {
        throw new AppError("MEDIA_UPLOAD_FAILED", "Không tải được ảnh lên Cloudinary. Vui lòng thử lại.", 502);
      }
      return {
        url: result.secure_url,
        mimeType: `image/${inspected.format}`,
        byteSize: result.bytes ?? bytes.length,
        width: result.width ?? inspected.width,
        height: result.height ?? inspected.height,
      };
    },

    async uploadVoice(folder, bytes, declaredMime, declaredDurationSeconds, scopeTag) {
      const inspected = inspectScopedVoice(bytes, declaredMime, declaredDurationSeconds);
      const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
      const nonce = randomBytes(4).toString("hex");
      const targetFolder = scopeTag ? `${folder}/${scopeTag}` : folder;
      const publicId = `${targetFolder}/${hash}_${nonce}`;

      const result = await new Promise<{ secure_url?: string; duration?: number; bytes?: number }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            ...options,
            resource_type: "video",
            type: "upload",
            public_id: publicId,
            overwrite: false,
            unique_filename: false,
            use_filename: false,
            format: "mp3",
          },
          (error, asset) => (error ? reject(error) : resolve((asset ?? {}) as { secure_url?: string; duration?: number; bytes?: number })),
        );
        stream.on("error", reject);
        stream.end(bytes);
      }).catch(() => {
        throw new AppError("MEDIA_UPLOAD_FAILED", "Không tải được tin nhắn thoại lên Cloudinary. Vui lòng thử lại.", 502);
      });

      const serverDuration = typeof result.duration === "number" && Number.isFinite(result.duration)
        ? Math.max(1, Math.round(result.duration))
        : inspected.durationSeconds;

      if (serverDuration > MAX_VOICE_DURATION_SECONDS) {
        throw new AppError("VOICE_TOO_LONG", "Tin nhắn thoại tối đa 2 phút (120 giây).", 400);
      }
      if (!result.secure_url || !isScopedCloudinaryUrl(result.secure_url, folder, scopeTag)) {
        throw new AppError("MEDIA_UPLOAD_FAILED", "Không tải được tin nhắn thoại lên Cloudinary. Vui lòng thử lại.", 502);
      }

      return {
        url: result.secure_url,
        mimeType: "audio/mpeg",
        byteSize: Math.min(result.bytes ?? bytes.length, MAX_SCOPED_MEDIA_BYTES),
        durationSeconds: serverDuration,
      };
    },
  };
}
