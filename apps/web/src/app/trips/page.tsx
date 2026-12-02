import type { Metadata, Route } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import AccessDenied from "@/components/access-denied";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { listMyTrips, type TripSummary } from "@/modules/trip-read/trip-read-service";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";
import { vietnamDateOf } from "@/modules/trip-requirement/trip-requirement-readiness";
import { AppError } from "@/server/http/app-error";
import { MyTripsView } from "./trips-view";
import { db } from "@/services";
import { summarizeSafetyAlertsForTrips } from "@/modules/safety-alerts/safety-alert-service";
import type { TripSafetyAlertCardSummary } from "@/modules/safety-alerts/safety-alert-contract";
import { listPublishedReferenceItineraries } from "@/modules/reference-itinerary/reference-itinerary-service";
import { referenceListQuerySchema, type ReferenceListQuery } from "@/modules/reference-itinerary/reference-itinerary-contract";

export const metadata: Metadata = {
  title: "Chuyến đi của tôi | Hà Giang Travel Assistant",
};

export default async function MyTripsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const currentTab = typeof params.tab === "string" ? params.tab : undefined;
  const isCompanionTab =
    currentTab === "companions" ||
    currentTab === "explore" ||
    currentTab === "mine" ||
    currentTab === "joined";
  // Spec R1: suggested trips live here as a third tab; guests can browse them (Q4).
  const isSuggestedTab = currentTab === "suggested";

  let items: TripSummary[] = [];
  let isGuest = false;

  try {
    const result = await listMyTrips(await headers(), tripReadDependencies, vietnamDateOf(new Date()));
    items = result.items;
  } catch (error: unknown) {
    if (error instanceof AppError && error.status === 401) {
      if (!isCompanionTab && !isSuggestedTab) {
        redirect(buildAuthLoginHref("/trips") as Route);
      }
      isGuest = true;
    } else if (error instanceof AppError && error.status === 403) {
      return <AccessDenied />;
    } else {
      throw error;
    }
  }

  let suggested: { items: Awaited<ReturnType<typeof listPublishedReferenceItineraries>>["items"]; query: ReferenceListQuery } | undefined;
  if (isSuggestedTab) {
    const parsed = referenceListQuerySchema.safeParse({
      ...(typeof params.theme === "string" ? { theme: params.theme } : {}),
      ...(typeof params.days === "string" ? { days: params.days } : {}),
      ...(typeof params.transport === "string" ? { transport: params.transport } : {}),
    });
    const query: ReferenceListQuery = parsed.success ? parsed.data : {};
    suggested = { items: (await listPublishedReferenceItineraries(query, db)).items, query };
  }

  const safetySummaries: Record<string, TripSafetyAlertCardSummary> =
    !isGuest && items.length > 0
      ? await summarizeSafetyAlertsForTrips(
          items.filter((t) => t.status !== "COMPLETED").map((t) => t.id),
          db,
        ).catch(() => ({}))
      : {};

  return (
    <MyTripsView
      items={items}
      isGuest={isGuest}
      initialTab={currentTab}
      suggested={suggested}
      safetySummaries={safetySummaries}
    />
  );
}
