import { requireActor, type AuthorizationDependencies } from "@/server/authorization/guard";
import type { Role } from "@/server/authorization/policy";

export type TravelerActor = { userId: string; role?: Role };

/** Better Auth establishes identity; the current persisted role grants capabilities. */
export async function requireTraveler(
  headers: Headers,
  dependencies: AuthorizationDependencies,
): Promise<TravelerActor> {
  const actor = await requireActor(headers, dependencies, "traveler");
  return { userId: actor.id, role: actor.role };
}
