export type CultureImageUpload = { ok: true; url: string; width: number; height: number } | { ok: false; message: string };

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_BYTES = 10 * 1024 * 1024;

/** Uploads one image file for a culture article; the caller adds the returned URL to the form's images. */
export async function uploadCultureImageFile(file: File): Promise<CultureImageUpload> {
  if (!ACCEPTED.includes(file.type)) return { ok: false, message: "Chọn ảnh JPEG, PNG, WebP hoặc AVIF." };
  if (file.size < 1 || file.size > MAX_BYTES) return { ok: false, message: "Ảnh tối đa 10 MB." };
  try {
    const response = await fetch("/api/admin/culture/images", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await response.json().catch(() => null)) as { success?: boolean; data?: { url?: unknown; width?: unknown; height?: unknown }; error?: { message?: string } } | null;
    const url = body?.data?.url;
    if (response.ok && body?.success && typeof url === "string") {
      return { ok: true, url, width: Number(body.data?.width) || 0, height: Number(body.data?.height) || 0 };
    }
    return { ok: false, message: body?.error?.message ?? "Không tải được ảnh. Thử lại." };
  } catch {
    return { ok: false, message: "Không nhận được kết quả tải ảnh. Thử lại." };
  }
}
