import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { requireActor } from "@/server/authorization/guard";
import { AppError } from "@/server/http/app-error";
import { cultureDependencies as deps } from "@/modules/culture/culture-server";
import { privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { runtimeDestinationImageProvider } from "@/modules/destination/cloudinary-provider";
import { imageBytes } from "@/modules/destination/destination-image-http";
import { uploadCultureImage } from "@/modules/culture/culture-image";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Thin boundary: Admin auth, read the image bytes, upload through the shared Cloudinary provider. */
export async function POST(request: Request) {
  try {
    await requireActor(request.headers, deps, "admin");
    const bytes = await imageBytes(request);
    const provider = await runtimeDestinationImageProvider();
    return privateResponse(apiSuccess(await uploadCultureImage(request.headers, bytes, deps, provider)));
  } catch (error) {
    return privateResponse(handleApiError(error instanceof AppError ? error : new Error("Culture image upload failed")));
  }
}
