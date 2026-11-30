import type { Route } from "next";
import { permanentRedirect } from "next/navigation";

/** Spec R2: the old list moved to the "Chuyến đi gợi ý" tab of "Chuyến đi của tôi". Filters are carried over. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const params = new URLSearchParams({ tab: "suggested" });
  for (const key of ["theme", "days", "transport"] as const) {
    const value = raw[key];
    if (typeof value === "string" && /^[A-Za-z0-9+-]{1,32}$/.test(value)) params.set(key, value);
  }
  permanentRedirect(`/trips?${params.toString()}` as Route);
}
