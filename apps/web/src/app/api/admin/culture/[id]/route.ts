import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { requireActor } from "@/server/authorization/guard";
import { cultureDependencies as deps } from "@/modules/culture/culture-server";
import { deleteCulture, getCulture, writeCulture } from "@/modules/culture/culture-service";
import { cultureJson, noCultureQuery, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { AppError } from "@/server/http/app-error";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try { await requireActor(request.headers, deps, "admin"); noCultureQuery(request); return privateResponse(apiSuccess(await getCulture(request.headers, (await context.params).id, deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
export async function PATCH(request: Request, context: Context) {
  try { await requireActor(request.headers, deps, "admin"); return privateResponse(apiMutationResult(await writeCulture(request.headers, await cultureJson(request), requireIdempotencyKey(request), (await context.params).id, deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
export async function DELETE(request: Request, context: Context) {
  try {
    await requireActor(request.headers, deps, "admin");
    noCultureQuery(request);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AppError("INVALID_ORIGIN", "Yêu cầu không hợp lệ.", 403);
    return privateResponse(apiMutationResult(await deleteCulture(request.headers, (await context.params).id, requireIdempotencyKey(request), deps)));
  } catch (error) { return privateResponse(handleMutationApiError(error)); }
}
