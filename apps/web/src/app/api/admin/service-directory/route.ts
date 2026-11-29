import { apiMutationResult, apiSuccess } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { serviceDirectoryDependencies as deps } from "@/modules/service-directory/service-directory-server";
import { createServiceEntry, listServiceEntries } from "@/modules/service-directory/service-directory-service";

export async function GET(request: Request) {
  try { return privateResponse(apiSuccess(await listServiceEntries(request.headers, deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
export async function POST(request: Request) {
  try { return privateResponse(apiMutationResult(await createServiceEntry(request.headers, await cultureJson(request), requireIdempotencyKey(request), deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
