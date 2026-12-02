import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { AppError } from "@/server/http/app-error";
import { companionNoStore } from "../trip-companions/companion-group-http";
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationDependencies,
} from "./notification-service";

function parseQuery(request: Request): Record<string, string> {
  const query: Record<string, string> = Object.create(null);
  for (const [key, value] of new URL(request.url).searchParams) {
    if (Object.hasOwn(query, key)) {
      throw new AppError("INVALID_NOTIFICATION_QUERY", "Tham số truy vấn không được lặp.", 400);
    }
    query[key] = value;
  }
  return query;
}

export async function notificationsListResponse(request: Request, deps: NotificationDependencies) {
  try {
    return companionNoStore(apiSuccess(await listUserNotifications(request.headers, parseQuery(request), deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function notificationMarkReadResponse(request: Request, id: string, deps: NotificationDependencies) {
  try {
    return companionNoStore(apiSuccess(await markNotificationRead(request.headers, id, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function notificationsMarkAllReadResponse(request: Request, deps: NotificationDependencies) {
  try {
    return companionNoStore(apiSuccess(await markAllNotificationsRead(request.headers, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}
