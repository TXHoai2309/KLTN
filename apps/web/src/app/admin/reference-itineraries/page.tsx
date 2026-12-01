import { headers } from "next/headers";
import AccessDenied from "@/components/access-denied";
import { culturePageAccess } from "../culture/page-access";
import { listReferenceItineraries } from "@/modules/reference-itinerary/reference-itinerary-service";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import "../destinations/destinations.css";
import "./reference-admin.css";
import ReferenceItineraryList from "./reference-itinerary-list";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!await culturePageAccess("/admin/reference-itineraries")) return <AccessDenied />;
  const { items } = await listReferenceItineraries(await headers(), deps);
  return <ReferenceItineraryList items={items} />;
}
