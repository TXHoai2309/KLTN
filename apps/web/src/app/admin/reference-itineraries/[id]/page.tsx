import { headers } from "next/headers";
import { notFound } from "next/navigation";
import AccessDenied from "@/components/access-denied";
import { AppError } from "@/server/http/app-error";
import { culturePageAccess } from "../../culture/page-access";
import { destinationOptions } from "../destination-options";
import { getReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import ReferenceEditor from "../reference-editor";
import "@/components/admin/admin-form-shell.css";
import "../reference-admin.css";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!await culturePageAccess(`/admin/reference-itineraries/${id}`)) return <AccessDenied />;
  const initial = await getReferenceItinerary(await headers(), id, deps).catch(error => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  return <ReferenceEditor initial={initial} destinations={await destinationOptions()} />;
}
