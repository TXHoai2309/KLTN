import Link from "next/link";
import type { Metadata, Route } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowLeft, Compass } from "lucide-react";
import { db } from "@/services";
import { AppError } from "@/server/http/app-error";
import { authorizationDependencies } from "@/server/authorization/server";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { getDestinationVisual } from "@/lib/destination-visuals";
import { cleanPlaceDisplayName } from "@/lib/traveler-display-clean";
import { TravelSafetyNote } from "@/components/travel-safety-note";
import {
  getPublishedReferenceItinerary,
  getReferenceSampleTimeline,
  listPublishedReferenceItineraries,
} from "@/modules/reference-itinerary/reference-itinerary-service";
import { referenceItineraryDependencies } from "@/modules/reference-itinerary/reference-itinerary-server";
import { PACE_LABEL, THEME_LABEL, TRANSPORT_LABEL } from "@/modules/reference-itinerary/reference-itinerary-contract";
import { formatBestMonths } from "@/modules/destination/public-destination-contract";
import { getReferenceSuggestions, type ReferenceSuggestions } from "@/modules/reference-itinerary/reference-itinerary-suggestions";
import { tripsageFuelPriceRuntime, tripsagePlacesRuntime } from "@/modules/tripsage-chat/tripsage-chat-runtime";
import { toReferenceFuelPrice, type ReferenceFuelPrice } from "@/modules/reference-itinerary/reference-itinerary-cost";
import SuggestedWorkspace from "./suggested-workspace";
import "../suggested.css";
import "@/modules/trip-weather/trip-weather.css";

export const dynamic = "force-dynamic";
const read = cache((slug: string) => getPublishedReferenceItinerary(slug, db));
/** A first view waits at most this long for Places; the lookup then finishes in the background and fills the cache. */
const SUGGESTION_WAIT_MS = 6_000;
const FUEL_WAIT_MS = 3_000;
const within = <T,>(promise: Promise<T>, ms: number, fallback: T) =>
  Promise.race([promise.catch(() => fallback), new Promise<T>(resolve => setTimeout(() => resolve(fallback), ms))]);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  try {
    const item = await read((await params).slug);
    return { title: `${item.title} | Chuyến đi gợi ý`, description: item.summary.slice(0, 155) };
  } catch {
    return { title: "Chuyến đi gợi ý | Hà Giang Travel Assistant" };
  }
}

/** Spec R2/R4: a suggested trip's detail inside "Chuyến đi của tôi". Guests can read it (Q4); copying needs sign-in. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const item = await read(slug).catch(error => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const [session, sample, allPublished] = await Promise.all([
    authorizationDependencies.resolveSession(await headers()).catch(() => null),
    getReferenceSampleTimeline(slug, referenceItineraryDependencies).catch(() => null),
    item.durationDays <= 2
      ? listPublishedReferenceItineraries({}, db).catch(() => ({ items: [] }))
      : Promise.resolve({ items: [] }),
  ]);
  const longerSuggestions = item.durationDays <= 2
    ? allPublished.items
        .filter(candidate => candidate.slug !== item.slug && candidate.durationDays >= 3)
        .sort((a, b) => {
          const aShare = a.transports.some(t => item.transports.includes(t)) ? 0 : 1;
          const bShare = b.transports.some(t => item.transports.includes(t)) ? 0 : 1;
          return aShare - bShare || a.durationDays - b.durationDays;
        })
        .slice(0, 3)
        .map(candidate => ({
          slug: candidate.slug,
          title: candidate.title,
          durationDays: candidate.durationDays,
          stopCount: candidate.stopCount,
        }))
    : [];
  const [suggestions, fuel] = await Promise.all([
    within<ReferenceSuggestions>(getReferenceSuggestions(item, sample?.timeline.days ?? null, { database: db, places: tripsagePlacesRuntime() }), SUGGESTION_WAIT_MS, { items: [], fetchedAt: null }),
    within(tripsageFuelPriceRuntime()().then(toReferenceFuelPrice), FUEL_WAIT_MS, null as ReferenceFuelPrice),
  ]);
  const months = formatBestMonths(item.bestMonths);
  const stopCount = item.days.reduce((sum, day) => sum + day.stops.length, 0);
  const facts = [
    { value: `${item.durationDays} ngày`, label: "Thời lượng" },
    { value: `${stopCount} điểm`, label: "Điểm ghé" },
    { value: `Nhịp ${PACE_LABEL[item.pace].toLowerCase()}`, label: "Nhịp đi" },
    { value: item.transports.map(t => TRANSPORT_LABEL[t]).join(", "), label: "Phương tiện" },
    ...(months ? [{ value: months, label: "Nên đi" }] : []),
  ];
  const dayInfo = item.days.map(day => ({ dayIndex: day.dayIndex, note: day.note, overnightTown: day.overnightTown }));
  const stopOrder = item.days.map(day => ({
    dayIndex: day.dayIndex, note: day.note, overnightTown: day.overnightTown,
    stops: day.stops.map(stop => ({ destinationId: stop.destinationId, name: cleanPlaceDisplayName(stop.name) || stop.name })),
  }));
  const stopMeta = Object.fromEntries(
    item.days.flatMap(day =>
      day.stops.map(stop => [
        stop.destinationId,
        {
          image: stop.image,
          area: stop.area,
          latitude: stop.facts.latitude,
          longitude: stop.facts.longitude,
          name: stop.name,
        },
      ]),
    ),
  );
  const seenImages = new Set<string>();
  const gallery: { url: string; alt: string }[] = [];
  for (const stop of item.days.flatMap(d => d.stops)) {
    if (stop.image?.url && !seenImages.has(stop.image.url)) {
      seenImages.add(stop.image.url);
      gallery.push({ url: stop.image.url, alt: stop.image.alt || stop.name });
    }
    if (gallery.length >= 3) break;
  }
  const fallbackGallery = [
    {
      url: getDestinationVisual(item.title, item.days[0]?.overnightTown ?? "Hà Giang").src,
      alt: item.title,
    },
    { url: "/images/gallery/ha-giang-twin-mountain.webp", alt: "Núi Đôi Quản Bạ, Hà Giang" },
    { url: "/images/gallery/ha-giang-terraces-golden.webp", alt: "Cung đường vùng cao Hà Giang" },
  ];
  for (const fb of fallbackGallery) {
    if (gallery.length >= 3) break;
    if (!seenImages.has(fb.url)) {
      seenImages.add(fb.url);
      gallery.push(fb);
    }
  }
  const overnightAreas = [...new Set(item.days.map(d => d.overnightTown).filter((t): t is string => Boolean(t)))];

  return (
    <main className="sg-page" lang="vi">
      <Link href={"/trips?tab=suggested" as Route} className="it-back">
        <ArrowLeft size={16} aria-hidden="true" />
        Tất cả chuyến đi gợi ý
      </Link>
      <header className="sg-hero">
        <div className="sg-hero-text">
          <span className="it-tags" aria-label="Chủ đề">
            {item.themes.map(theme => (
              <span key={theme} className="it-tag">
                {THEME_LABEL[theme]}
              </span>
            ))}
          </span>
          <h1>{item.title}</h1>
          <p className="sg-hero-summary">{item.summary}</p>
          <dl className="sg-facts">
            {facts.map(fact => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="sg-hero-media">
          <div className={`sg-gallery sg-gallery--${gallery.length >= 3 ? 3 : gallery.length === 2 ? 2 : 1}`}>
            {gallery.map((photo, index) => (
              <div
                key={photo.url}
                className={`sg-gallery-item${index === 0 ? " sg-gallery-item--lead" : ""}`}
              >
                <img src={photo.url} alt={photo.alt} loading={index === 0 ? "eager" : "lazy"} />
              </div>
            ))}
          </div>
          {overnightAreas.length > 0 && (
            <p className="sg-hero-route-note">
              <Compass size={14} aria-hidden="true" />
              <span>Nghỉ đêm dự kiến: {overnightAreas.join(" · ")}</span>
            </p>
          )}
        </div>
      </header>
      <SuggestedWorkspace
        slug={item.slug}
        durationDays={item.durationDays}
        longerSuggestions={longerSuggestions}
        transports={item.transports}
        signedIn={Boolean(session?.user?.id)}
        loginHref={buildAuthLoginHref(`/trips/suggested/${item.slug}`)}
        sample={sample}
        suggestions={suggestions.items}
        fuel={fuel}
        dayInfo={dayInfo}
        stopOrder={stopOrder}
        stopMeta={stopMeta}
        side={
          <>
            <TravelSafetyNote />
            {item.relatedCulture.length > 0 && (
              <section className="it-culture" aria-labelledby="it-culture-title">
                <h2 id="it-culture-title">Văn hóa trên đường đi</h2>
                <ul>{item.relatedCulture.map(culture => <li key={culture.id}><Link href={`/culture/${culture.id}` as Route}>{culture.title}</Link></li>)}</ul>
              </section>
            )}
            <p className="it-source">
              {item.sourceNote ?? "Nhóm biên soạn."}
              {item.reviewedAt ? ` Cập nhật ${item.reviewedAt.split("-").reverse().join("/")}.` : ""}
            </p>
          </>
        }
      />
    </main>
  );
}
