import { notificationsMarkAllReadResponse } from "@/modules/notifications/notification-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return notificationsMarkAllReadResponse(request, tripReadDependencies);
}
