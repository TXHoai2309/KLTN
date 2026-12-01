import { apiMutationResult } from "@/server/http/api-response";
import { handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { requireActor } from "@/server/authorization/guard";
import { AppError } from "@/server/http/app-error";
import { cultureDependencies as deps } from "@/modules/culture/culture-server";
import { restoreCulture } from "@/modules/culture/culture-service";
import { noCultureQuery, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    await requireActor(request.headers, deps, "admin");
    noCultureQuery(request);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AppError("INVALID_ORIGIN", "Yêu cầu không hợp lệ.", 403);
    return privateResponse(apiMutationResult(await restoreCulture(request.headers, (await context.params).id, requireIdempotencyKey(request), deps)));
  } catch (error) {
    return privateResponse(handleMutationApiError(error));
  }
}
