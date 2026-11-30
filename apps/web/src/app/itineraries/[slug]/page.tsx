import type { Route } from "next";
import { permanentRedirect } from "next/navigation";
import { referenceSlugSchema } from "@/modules/reference-itinerary/reference-itinerary-contract";

/** Spec R2: old links keep working; the detail now lives at /trips/suggested/[slug]. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  permanentRedirect((referenceSlugSchema.safeParse(slug).success ? `/trips/suggested/${slug}` : "/trips?tab=suggested") as Route);
}
