import { apiMutationResult } from "@/server/http/api-response";
import { handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { serviceDirectoryDependencies as deps } from "@/modules/service-directory/service-directory-server";
import { updateServiceEntry } from "@/modules/service-directory/service-directory-service";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try { return privateResponse(apiMutationResult(await updateServiceEntry(request.headers, (await context.params).id, await cultureJson(request), requireIdempotencyKey(request), deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
