import { notificationsListResponse } from "@/modules/notifications/notification-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return notificationsListResponse(request, tripReadDependencies);
}
