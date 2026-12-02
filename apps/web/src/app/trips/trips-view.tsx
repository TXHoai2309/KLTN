"use client";

import { DaySun, StopWeather, TripPlanningNotes, TripWeatherFootnote } from "@/modules/trip-weather/trip-weather-inline";
import { TravelSafetyNote } from "@/components/travel-safety-note";
import { TripWeatherProvider } from "@/modules/trip-weather/trip-weather-state";
import Link from "next/link";
import { BREAKFAST_MINUTES, MORNING_DEPARTURE_MINUTE } from "@/modules/trip-planner/planner-engine";
import { Fragment, useEffect, useRef, useState, useMemo, type CSSProperties } from "react";
import { travelerButtonClassName } from "@/components/traveler-ui/traveler-button";
import { TravelerDayTabs, travelerDayColorVar, type TravelerDayTabItem } from "@/components/traveler-ui/traveler-day-tabs";
import { buildDayTimelineTravelLeg, DayTimeline, resolveDayRouteLabel, resolveLegGapBreakdown, type DayTimelineDay, type DayTimelineStop } from "@/components/trip-timeline/day-timeline";
import { splitTripNearbyBySlot } from "@/components/trip-timeline/suggestion-markers";
import { resolveOvernightCheckinPresentation, resolvePreviousOvernightArea } from "@/lib/overnight-anchor";
import { buildDayEveningPlan } from "@/components/trip-timeline/evening-plan";
import { RouteStrip } from "@/components/trip-timeline/route-strip";
import { buildDataTripTitle, daysUntilTrip, formatTravelerOriginLabel } from "@/lib/traveler-trip-title";
import { uncheckedItemLabel } from "@/modules/trip-save/unchecked-checks";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CalendarDays,
  CarFront,
  Clock3,
  Compass,
  Layers,
  Map,
  MapPin,
  Mountain,
  Navigation,
  Plus,
  Sparkles,
  ChevronRight,
  CheckCircle2,
  Pencil,
  Users,
  LogOut,
  LoaderCircle,
  Home,
  Flag,
  Coffee,
  Moon,
  Search,
  Settings,
  UtensilsCrossed,
  BedDouble,
  Eye,
  MoreHorizontal,
  X,
  Signpost,
} from "lucide-react";
import { SuggestedTripsTab } from "./suggested/suggested-trips-tab";
import type { ReferenceItinerarySummaryDto, ReferenceListQuery } from "@/modules/reference-itinerary/reference-itinerary-contract";

import { PlacePreviewModal } from "@/components/place-preview/place-preview-modal";
import { TripCostEstimateSection, TripPinnedSection } from "@/components/trip-pinned/trip-pinned-section";
import { journeyVisitFingerprint } from "@/modules/trip-origin/journey-saved-contract";
import {
  accessLegOutboundDistanceKm,
  applyTransportSelectionToAccessLeg,
  buildAccessDirectionSchedule,
  type AccessLegPart,
  type TransportOptionSelection,
} from "@/modules/tripsage-chat/tripsage-access-leg";
import { TripsageAccessLegCard } from "@/components/tripsage-chat/tripsage-access-leg-card";
import type { PinnedItem } from "@/modules/trip-save/trip-pin-contract";
import { formatClockMinute, resolveDay1ArrivalGuard } from "@/lib/clock-format";
import { canPreviewPlace, type PlacePreviewTarget } from "@/lib/place-preview-url";

import {
  lunchBreakAfter,
  breakfastText,
  nightRestText,
  dayDepartureMinute,
  travelOnlyReturnStartMinute,
  ItineraryDayDepartureCard,
  ItineraryOriginDepartureCard,
  ItineraryOriginReturnCard,
  isDestinationOutsideHaGiangCity,
  shouldShowHaGiangArrivalPrep,
  durationText,
} from "@/components/trip-planner/planner-presentation";
import { formatMinuteLabel } from "@/modules/trip-origin/journey-time-utils";
import { WAY_TO_HA_GIANG_LABELS } from "@/modules/trip-origin/trip-origin-contract";
import { TripJourneyEditModal } from "@/components/trip-origin/trip-journey-edit-modal";

import { Card } from "@KLTN/ui/components/card";
import { Empty } from "@KLTN/ui/components/empty";
import { Button } from "@KLTN/ui/components/button";
import { Input } from "@KLTN/ui/components/input";
import { toast } from "sonner";
import type { TripDetail, TripSummary } from "@/modules/trip-read/trip-read-service";
import type { TripStatus } from "@/modules/trip-read/trip-status";
import { applyTripChange, type TripChange } from "@/modules/trip-read/trip-management-client";
import { leaveCompanionTrip } from "@/modules/trip-companions/companion-client";
import { CompanionDiscoveryView } from "@/components/trip-companions/companion-discovery-view";
import { TripManagementActions } from "./trip-management-actions";
import TripFavoriteButton from "./trip-favorite-button";
import { ItineraryMap } from "@/components/trip-planner/itinerary-map";
import type { PlannerDay, PlannerStop, TravelLeg } from "@/modules/trip-planner/planner-contract";
import { getDestinationCoordinates, getDestinationVisual } from "@/lib/destination-visuals";
import { cleanAreaDisplayLabel, cleanPlaceDisplayName, cleanTravelerDisplay } from "@/lib/traveler-display-clean";
import { TripSafetyBanner } from "@/components/safety-alerts/trip-safety-banner";
import type { TripSafetyAlertCardSummary } from "@/modules/safety-alerts/safety-alert-contract";

function MemberLeaveAction({
  trip,
  onLeft,
}: {
  trip: TripSummary;
  onLeft: (tripId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      dialogRef.current?.showModal();
      cancelBtnRef.current?.focus();
    } else {
      dialogRef.current?.close();
    }
  }, [open]);

  async function handleConfirmLeave() {
    if (!trip.publicationId || pending) return;
    setPending(true);
    setErrorMsg("");

    const key = crypto.randomUUID();
    const result = await leaveCompanionTrip(trip.publicationId, key);
    setPending(false);

    if (result.status === "SUCCESS") {
      setOpen(false);
      toast.success("Đã rời chuyến đi đồng hành thành công.");
      onLeft(trip.id);
    } else {
      setErrorMsg(
        result.status === "UNKNOWN"
          ? "Kết quả chưa chắc chắn. Vui lòng thử lại."
          : result.error?.message || "Không thể rời chuyến đi lúc này."
      );
    }
  }

  return (
    <>
      <div className="my-trips-management">
        <Button
          variant="outline"
          className="my-trips-leave-button"
          onClick={() => {
            setErrorMsg("");
            setOpen(true);
          }}
          disabled={pending}
        >
          <LogOut size={14} aria-hidden="true" />
          <span>Rời chuyến</span>
        </Button>
      </div>

      <dialog
        ref={dialogRef}
        className="my-trips-dialog"
        onCancel={(e) => {
          if (pending) e.preventDefault();
          else setOpen(false);
        }}
      >
        <h2>Rời chuyến đi đồng hành?</h2>
        <p className="my-trips-dialog-trip">
          Chuyến đi {trip.durationDays} ngày · {dateLabel(trip.startDate)} – {dateLabel(trip.endDate)}
        </p>
        <p>
          Bạn sẽ trả lại 1 chỗ cho đoàn {trip.hostName ? `của ${trip.hostName}` : ""} và không còn quyền truy cập nhóm trò chuyện. Chuyến đi sẽ được gỡ khỏi danh sách của bạn.
        </p>
        {errorMsg && (
          <p role="alert" className="my-trips-mutation-feedback">
            {errorMsg}
          </p>
        )}
        <div className="my-trips-dialog-actions">
          <Button
            ref={cancelBtnRef}
            variant="outline"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            Hủy
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => void handleConfirmLeave()}
            aria-busy={pending}
          >
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {pending ? "Đang rời nhóm…" : "Xác nhận rời chuyến"}
          </Button>
        </div>
      </dialog>
    </>
  );
}

const groups: { status: TripStatus; label: string; desc: string }[] = [
  { status: "UPCOMING", label: "Sắp tới", desc: "Hành trình đã lên lịch và sẵn sàng khởi hành" },
  { status: "ONGOING", label: "Đang diễn ra", desc: "Chuyến đi đang trong thời gian khám phá Hà Giang" },
  { status: "COMPLETED", label: "Đã hoàn thành", desc: "Các chuyến đi đã hoàn thành và lưu giữ kỷ niệm" },
];

const transportLabel = (transport: TripSummary["transport"]) =>
  transport === "MOTORCYCLE" ? "Xe máy" : "Ô tô";
const tripTitle = (trip: TripSummary) => {
  const built = buildDataTripTitle({
    companionTitle: trip.companionTitle,
    homeCity: trip.homeCity,
    originLabel: trip.originLabel,
    firstArea: trip.firstArea,
    lastArea: trip.lastArea,
    startDate: trip.startDate,
    endDate: trip.endDate,
    durationDays: trip.durationDays,
  });
  return built.trim() || `Chuyến đi ${trip.durationDays} ngày`;
};
const dateLabel = (date: string) =>
  `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
function shiftIsoDate(iso: string | undefined, deltaDays: number): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}
const shortDayMonth = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");
const minuteLabel = (minute: number) => formatClockMinute(minute);
const visitLabel = (count: number) => `${count} điểm dừng`;

function normalizeTripSearch(value: string) {
  return value.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replace(/đ/g, "d")
    .replace(/\s+/g, " ").trim();
}

export function filterTripsBySearch(items: TripSummary[], query: string) {
  const search = normalizeTripSearch(query);
  if (!search) return items;

  return items.filter((trip) => [
    tripTitle(trip),
    dateLabel(trip.startDate),
    dateLabel(trip.endDate),
    transportLabel(trip.transport),
  ].some((value) => normalizeTripSearch(value).includes(search)));
}

/** The destination's own photo; a broken link falls back to the scenic picture. */
function VisitPhoto({ image, fallback }: { image?: { url: string; alt: string }; fallback: { src: string; alt: string } }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const usable = image && image.url !== failedUrl;
  return (
    <img
      src={usable ? image.url : fallback.src}
      alt={usable ? image.alt : fallback.alt}
      className="my-trips-visit-photo"
      loading="lazy"
      onError={() => { if (usable) setFailedUrl(image.url); }}
    />
  );
}

function TripCardPhoto({
  image,
  fallbackSrc,
  fallbackAlt,
  loading = "lazy",
}: {
  image?: { url: string; alt: string } | null;
  fallbackSrc: string;
  fallbackAlt: string;
  loading?: "eager" | "lazy";
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const usable = image && image.url !== failedUrl;
  return (
    <img
      src={usable ? image.url : fallbackSrc}
      alt={usable ? image.alt : fallbackAlt}
      loading={loading}
      onError={() => { if (usable) setFailedUrl(image.url); }}
    />
  );
}

function getTripHeroImage(durationDays: number, index = 0): string {
  const photos = [
    "/images/gallery/ha-giang-terraces-golden.webp",
    "/images/gallery/ha-giang-stone-village-plum.webp",
    "/images/gallery/ha-giang-twin-mountain.webp",
    "/images/gallery/ha-giang-buckwheat-slope.webp",
    "/images/gallery/ha-giang-buckwheat-harvest.webp",
    "/images/ha-giang-hero.webp",
  ];
  if (durationDays >= 4) return photos[index % 2 === 0 ? 0 : 5];
  if (durationDays === 3) return photos[1];
  if (durationDays === 2) return photos[2];
  return photos[3];
}


type MainTab = "my-trips" | "companions" | "suggested";

export function MyTripsView({
  items: initialItems,
  isGuest = false,
  initialTab,
  suggested,
  safetySummaries = {},
}: {
  items: TripSummary[];
  isGuest?: boolean;
  initialTab?: string;
  /** Spec R1: published suggested trips and the active filters, present when the "suggested" tab is open. */
  suggested?: { items: ReferenceItinerarySummaryDto[]; query: ReferenceListQuery };
  safetySummaries?: Record<string, TripSafetyAlertCardSummary>;
}) {
  const [items, setItems] = useState(initialItems);
  const [announcement, setAnnouncement] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | TripStatus>("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [openMenuTripId, setOpenMenuTripId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusGroup = useRef<TripStatus | null>(null);

  useEffect(() => {
    if (!openMenuTripId) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(`[data-trip-overflow-menu="${openMenuTripId}"]`)) return;
      setOpenMenuTripId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuTripId(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuTripId]);
  const router = useRouter();
  const searchParams = useSearchParams();

  const tabParam = searchParams.get("tab") ?? initialTab;
  const isCompanionScope =
    tabParam === "companions" ||
    tabParam === "explore" ||
    tabParam === "mine" ||
    tabParam === "joined";

  const [mainTab, setMainTab] = useState<MainTab>(
    isCompanionScope ? "companions" : tabParam === "suggested" ? "suggested" : "my-trips"
  );

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  useEffect(() => {
    const currentTab = searchParams.get("tab");
    const isComp =
      currentTab === "companions" ||
      currentTab === "explore" ||
      currentTab === "mine" ||
      currentTab === "joined";
    setMainTab(isComp ? "companions" : currentTab === "suggested" ? "suggested" : "my-trips");
  }, [searchParams]);

  useEffect(() => {
    if (focusGroup.current) {
      document.getElementById(`trips-${focusGroup.current}`)?.focus();
      focusGroup.current = null;
    }
  }, [items]);

  function confirmed(change: TripChange) {
    setItems((current) => applyTripChange(current, { status: "SUCCESS", data: change }));
    focusGroup.current = "deleted" in change ? null : change.status;
    setAnnouncement(
      "deleted" in change
        ? "Đã xóa chuyến đi khỏi danh sách."
        : `Đã cập nhật chuyến đi vào nhóm ${groups.find((group) => group.status === change.status)!.label}.`
    );
    router.refresh();
  }

  function handleSelectMainTab(next: MainTab) {
    if (next === "my-trips" && isGuest) {
      router.push("/login?returnTo=%2Ftrips" as Route);
      return;
    }
    setMainTab(next);
    if (next === "my-trips") {
      router.replace("/trips" as Route, { scroll: false });
    } else if (next === "suggested") {
      // The list is loaded by the server page, so navigate instead of only switching state.
      router.push("/trips?tab=suggested" as Route, { scroll: false });
    } else {
      router.replace("/trips?tab=companions" as Route, { scroll: false });
    }
  }

  const matchingItems = useMemo(() => filterTripsBySearch(items, searchQuery), [items, searchQuery]);

  const counts = useMemo(() => {
    return {
      ALL: matchingItems.length,
      UPCOMING: matchingItems.filter((i) => i.status === "UPCOMING").length,
      ONGOING: matchingItems.filter((i) => i.status === "ONGOING").length,
      COMPLETED: matchingItems.filter((i) => i.status === "COMPLETED").length,
    };
  }, [matchingItems]);
  const visibleCount = counts[statusFilter];
  const searchResult = visibleCount > 0
    ? `Tìm thấy ${visibleCount} chuyến đi.`
    : "Không tìm thấy chuyến đi phù hợp.";

  return (
    <main className="my-trips-page" lang="vi">
      {/* Top 2-Level Main Tabs: Hành trình của tôi vs Tìm bạn đồng hành */}
      <div className="my-trips-segmented-nav" role="tablist" aria-label="Phân loại quản lý chuyến đi">
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === "my-trips"}
          className={`my-trips-tab-button ${mainTab === "my-trips" ? "is-active" : ""}`}
          onClick={() => handleSelectMainTab("my-trips")}
        >
          <CalendarDays size={18} aria-hidden="true" />
          <span>Hành trình của tôi</span>
          {items.length > 0 && <span className="my-trips-tab-count">{items.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === "companions"}
          className={`my-trips-tab-button ${mainTab === "companions" ? "is-active" : ""}`}
          onClick={() => handleSelectMainTab("companions")}
        >
          <Users size={18} aria-hidden="true" />
          <span>Tìm bạn đồng hành</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === "suggested"}
          className={`my-trips-tab-button ${mainTab === "suggested" ? "is-active" : ""}`}
          onClick={() => handleSelectMainTab("suggested")}
        >
          <Signpost size={18} aria-hidden="true" />
          <span>Chuyến đi gợi ý</span>
        </button>
      </div>

      {mainTab === "suggested" ? (
        suggested ? <SuggestedTripsTab items={suggested.items} query={suggested.query} /> : <p className="my-trips-state" role="status">Đang tải chuyến đi gợi ý…</p>
      ) : mainTab === "companions" ? (
        <div className="my-trips-companions-section">
          <CompanionDiscoveryView
            initialTab={
              tabParam === "mine"
                ? "mine"
                : tabParam === "joined"
                  ? "joined"
                  : "explore"
            }
          />
        </div>
      ) : (
        <>
          {/* Editorial Header */}
          <div className="my-trips-heading">
            <div className="my-trips-heading-copy">
              <h1>Chuyến đi của tôi</h1>
              <p>Xem các hành trình đã lưu và tiếp tục chuẩn bị cho chuyến đi.</p>
            </div>

            <Link className={travelerButtonClassName({ variant: "primary", size: "md" })} href="/trips/new">
              <Plus size={16} aria-hidden="true" />
              <span>Tạo chuyến đi</span>
            </Link>
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {searchQuery ? searchResult : ""}
          </p>
          <p className="sr-only" role="status">
            {announcement}
          </p>

          {/* Compact toolbar: filter chips + icon search toggle (design §4.3) */}
          <div className="my-trips-toolbar">
            {items.length > 0 && (
              <div className="my-trips-filter-bar" role="tablist" aria-label="Lọc trạng thái chuyến đi">
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === "ALL"}
                  className={`my-trips-filter-pill ${statusFilter === "ALL" ? "is-active" : ""}`}
                  onClick={() => setStatusFilter("ALL")}
                >
                  <span>Tất cả</span>
                  <span className="my-trips-filter-count">{counts.ALL}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === "UPCOMING"}
                  className={`my-trips-filter-pill ${statusFilter === "UPCOMING" ? "is-active" : ""}`}
                  onClick={() => setStatusFilter("UPCOMING")}
                >
                  <span>Sắp tới</span>
                  <span className="my-trips-filter-count">{counts.UPCOMING}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === "ONGOING"}
                  className={`my-trips-filter-pill ${statusFilter === "ONGOING" ? "is-active" : ""}`}
                  onClick={() => setStatusFilter("ONGOING")}
                >
                  <span>Đang diễn ra</span>
                  <span className="my-trips-filter-count">{counts.ONGOING}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === "COMPLETED"}
                  className={`my-trips-filter-pill ${statusFilter === "COMPLETED" ? "is-active" : ""}`}
                  onClick={() => setStatusFilter("COMPLETED")}
                >
                  <span>Đã hoàn thành</span>
                  <span className="my-trips-filter-count">{counts.COMPLETED}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              className={travelerButtonClassName({ variant: "icon", size: "md", className: "my-trips-search-toggle" })}
              aria-label="Mở tìm kiếm chuyến đi"
              aria-expanded={searchOpen || Boolean(searchQuery)}
              onClick={() => {
                setSearchOpen((prev) => !prev);
                setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
            >
              <Search size={16} aria-hidden="true" />
            </button>
          </div>

          <form
            className={`my-trips-search${searchOpen || searchQuery ? "" : " is-collapsed"}`}
            role="search"
            aria-label="Tìm kiếm chuyến đi đã lưu"
            onSubmit={(event) => {
              event.preventDefault();
              setSearchQuery(searchInput.trim());
            }}
          >
            <Input
              ref={searchInputRef}
              type="search"
              className="my-trips-search-input"
              aria-label="Tên chuyến, ngày đi hoặc phương tiện"
              placeholder="Tên chuyến, ngày đi hoặc phương tiện"
              value={searchInput}
              onChange={(event) => {
                const value = event.target.value;
                setSearchInput(value);
                if (!value) setSearchQuery("");
              }}
            />
            <Button className="my-trips-search-button" variant="outline" type="submit">
              <Search size={16} aria-hidden="true" />
              Tìm chuyến đi
            </Button>
          </form>

          {searchQuery && (
            <div className="my-trips-search-summary">
              <p>{searchResult}</p>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
              >
                Xóa tìm kiếm
              </Button>
            </div>
          )}

          {(() => {
            const affectedTrips = items
              .map((trip) => ({ trip, summary: safetySummaries[trip.id] }))
              .filter(
                (entry): entry is { trip: TripSummary; summary: TripSafetyAlertCardSummary } =>
                  Boolean(entry.summary),
              );
            if (affectedTrips.length === 0) return null;
            const anyHigh = affectedTrips.some((e) => e.summary.hasHigh);
            return (
              <section
                className={`my-trips-safety-overview${anyHigh ? " is-high" : ""}`}
                aria-label="Cảnh báo đường đèo gần chuyến đi của bạn"
              >
                <div className="my-trips-safety-overview-head">
                  <span className="my-trips-safety-overview-title">
                    <AlertTriangle size={15} aria-hidden="true" />
                    <span>
                      Có cảnh báo đường đèo gần {affectedTrips.length === 1 ? "chuyến đi" : `${affectedTrips.length} chuyến đi`} sắp tới của bạn
                    </span>
                  </span>
                  <Link className="my-trips-safety-overview-map-link" href={"/safety-alerts" as Route}>
                    Xem bản đồ cảnh báo
                  </Link>
                </div>
                <ul className="my-trips-safety-overview-list">
                  {affectedTrips.map(({ trip, summary }) => {
                    const href =
                      trip.role === "MEMBER" && trip.publicationId
                        ? (`/trip-companions/${trip.publicationId}/group` as Route)
                        : (`/trips/${trip.id}` as Route);
                    const distText = summary.nearestStopName
                      ? summary.nearestDistanceKm === 0 || summary.nearestDistanceKm === null
                        ? `tại ${summary.nearestStopName}`
                        : `cách ${summary.nearestStopName} ${summary.nearestDistanceKm.toLocaleString("vi-VN")} km`
                      : null;
                    return (
                      <li key={trip.id}>
                        <Link className="my-trips-safety-overview-item" prefetch={false} href={href}>
                          <span className="my-trips-safety-overview-copy">
                            <strong>{tripTitle(trip)}</strong>
                            <span>
                              {" · "}Có {summary.count} cảnh báo: {summary.topTitle}
                              {distText ? ` (${distText})` : ""}
                              {summary.count > 1 ? ` và ${summary.count - 1} cảnh báo khác` : ""}
                            </span>
                          </span>
                          <span className="my-trips-safety-strip-cta">Xem chi tiết →</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })()}

          {items.length === 0 && !searchQuery ? (
            <Empty className="my-trips-state" role="status">
              <div className="my-trips-state-illustration" aria-hidden="true">
                <Mountain size={44} />
              </div>
              <h2>Bạn chưa có chuyến đi nào.</h2>
              <p>Chưa có chuyến nào. Bắt đầu với trợ lý hoặc tự tạo lịch trình Hà Giang.</p>
              <Link className={travelerButtonClassName({ variant: "primary", size: "md" })} href="/trips/new">
                <Plus size={16} aria-hidden="true" />
                <span>Tạo chuyến đi đầu tiên</span>
              </Link>
            </Empty>
          ) : (
            groups.map((group) => {
              const trips = matchingItems.filter((item) => item.status === group.status);
              if (searchQuery && trips.length === 0) return null;
              const isHiddenByFilter = statusFilter !== "ALL" && statusFilter !== group.status;
              const featuredTrip =
                group.status === "UPCOMING" && !searchQuery && trips.length > 0 ? trips[0]! : null;
              const rowTrips = featuredTrip ? trips.slice(1) : trips;

              const renderOverflow = (trip: TripSummary) => {
                const isOpen = openMenuTripId === trip.id;
                return (
                  <details
                    className="tv-overflow-menu"
                    data-trip-overflow-menu={trip.id}
                    open={isOpen}
                  >
                    <summary
                      className={travelerButtonClassName({ variant: "icon", size: "sm" })}
                      aria-label={`Thao tác cho ${tripTitle(trip)}`}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setOpenMenuTripId((current) => (current === trip.id ? null : trip.id));
                      }}
                    >
                      <MoreHorizontal size={16} aria-hidden="true" />
                    </summary>
                    <div className="tv-overflow-menu-panel">
                      {trip.role === "MEMBER" && trip.publicationId ? (
                        <>
                          <Link
                            className="tv-overflow-item"
                            prefetch={false}
                            href={`/trip-companions/${trip.publicationId}/group` as Route}
                            onClick={() => setOpenMenuTripId(null)}
                          >
                            <Users size={15} aria-hidden="true" />
                            <span>Vào nhóm đồng hành</span>
                          </Link>
                          <MemberLeaveAction
                            trip={trip}
                            onLeft={(tripId) => {
                              setOpenMenuTripId(null);
                              setItems((current) => current.filter((item) => item.id !== tripId));
                              router.refresh();
                            }}
                          />
                        </>
                      ) : (
                        <>
                          {trip.publicationId && (
                            <>
                              {trip.status !== "COMPLETED" && (
                                <Link
                                  className="tv-overflow-item"
                                  prefetch={false}
                                  href={`/trips/${trip.id}/edit` as Route}
                                  onClick={() => setOpenMenuTripId(null)}
                                >
                                  <Pencil size={15} aria-hidden="true" />
                                  <span>Chỉnh sửa lịch gốc</span>
                                </Link>
                              )}
                              <Link
                                className="tv-overflow-item"
                                prefetch={false}
                                href={`/trips/${trip.id}` as Route}
                                onClick={() => setOpenMenuTripId(null)}
                              >
                                <Eye size={15} aria-hidden="true" />
                                <span>Chi tiết chuyến gốc</span>
                              </Link>
                              <Link
                                className="tv-overflow-item"
                                prefetch={false}
                                href={`/trip-companions/${trip.publicationId}/manage` as Route}
                                onClick={() => setOpenMenuTripId(null)}
                              >
                                <Settings size={15} aria-hidden="true" />
                                <span>Quản lý tuyển</span>
                              </Link>
                            </>
                          )}
                          <TripManagementActions
                            trip={trip}
                            onConfirmed={(change) => {
                              setOpenMenuTripId(null);
                              confirmed(change);
                            }}
                          />
                        </>
                      )}
                    </div>
                  </details>
                );
              };

              return (
                <section
                  className={`my-trips-group ${isHiddenByFilter ? "my-trips-group-filtered-out" : ""}`}
                  key={group.status}
                  aria-labelledby={`trips-${group.status}`}
                >
                  <div className="my-trips-group-heading">
                    <div className="my-trips-group-title-wrap">
                      <h2 id={`trips-${group.status}`} tabIndex={-1}>
                        {group.label}
                      </h2>
                      <span className="my-trips-group-badge">{trips.length}</span>
                    </div>
                  </div>

                  {trips.length === 0 ? (
                    <div className="my-trips-group-empty">
                      <div className="my-trips-group-empty-icon" aria-hidden="true">
                        <Compass size={22} />
                      </div>
                      <p>Chưa có chuyến đi trong nhóm này.</p>
                    </div>
                  ) : (
                    <>
                      {featuredTrip && (
                        <article className={`my-trips-featured${openMenuTripId === featuredTrip.id ? " is-menu-open" : ""}`}>
                          <div className="my-trips-featured-media" aria-hidden="true">
                            <TripCardPhoto
                              image={featuredTrip.firstStopImage}
                              fallbackSrc={getTripHeroImage(featuredTrip.durationDays, 0)}
                              fallbackAlt={tripTitle(featuredTrip)}
                              loading="eager"
                            />
                          </div>
                          <div className="my-trips-featured-body">
                            <div className="my-trips-featured-top">
                              <div className="my-trips-featured-text">
                                <h3 className="my-trips-featured-title">
                                  <Link
                                    className="my-trips-card-link"
                                    prefetch={false}
                                    href={
                                      featuredTrip.publicationId
                                        ? (`/trip-companions/${featuredTrip.publicationId}/group` as Route)
                                        : (`/trips/${featuredTrip.id}` as Route)
                                    }
                                  >
                                    {tripTitle(featuredTrip)}
                                  </Link>
                                </h3>
                                <p className="my-trips-row-meta">
                                  {[
                                    `${dateLabel(featuredTrip.startDate)} – ${dateLabel(featuredTrip.endDate)}`,
                                    transportLabel(featuredTrip.transport),
                                    visitLabel(featuredTrip.visitCount),
                                    featuredTrip.publicationId
                                      ? featuredTrip.role === "MEMBER"
                                        ? `Tham gia cùng ${featuredTrip.hostName || "chủ chuyến"}`
                                        : "Nhóm đồng hành"
                                      : null,
                                    daysUntilTrip(featuredTrip.startDate) !== null
                                      ? `còn ${daysUntilTrip(featuredTrip.startDate)} ngày`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              </div>
                              <div
                                className="my-trips-row-actions"
                                style={{ position: "relative", zIndex: 10 }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <TripFavoriteButton tripId={featuredTrip.id} isFavorite={featuredTrip.isFavorite} />
                                {renderOverflow(featuredTrip)}
                              </div>
                            </div>
                          </div>
                        </article>
                      )}

                      {rowTrips.length > 0 && (
                        <ul className="my-trips-compact-list">
                          {rowTrips.map((trip, tripIndex) => {
                            const href = trip.publicationId
                              ? (`/trip-companions/${trip.publicationId}/group` as Route)
                              : (`/trips/${trip.id}` as Route);
                            const groupNote =
                              trip.role === "MEMBER"
                                ? `Tham gia cùng ${trip.hostName || "chủ chuyến"}`
                                : trip.publicationId
                                  ? "Nhóm đồng hành"
                                  : null;
                            const completionNote =
                              trip.role === "MEMBER"
                                ? null
                                : trip.manuallyCompletedAt
                                  ? "Bạn đã đánh dấu hoàn thành thủ công."
                                  : trip.status === "COMPLETED"
                                    ? "Đã hoàn thành theo ngày kế hoạch; chưa đánh dấu thủ công."
                                    : null;
                            const rowNotes = [groupNote, completionNote].filter(Boolean).join(" · ");
                            return (
                              <li key={trip.id} className={`my-trips-row${openMenuTripId === trip.id ? " is-menu-open" : ""}`}>
                                <div className="my-trips-row-thumb" aria-hidden="true">
                                  <TripCardPhoto
                                    image={trip.firstStopImage}
                                    fallbackSrc={getTripHeroImage(trip.durationDays, tripIndex + 1)}
                                    fallbackAlt={tripTitle(trip)}
                                    loading="lazy"
                                  />
                                </div>
                                <div className="my-trips-row-main">
                                  <h3 className="my-trips-row-title">
                                    <Link className="my-trips-card-link" prefetch={false} href={href}>
                                      {tripTitle(trip)}
                                    </Link>
                                  </h3>
                                  <p className="my-trips-row-meta">
                                    {dateLabel(trip.startDate)} – {dateLabel(trip.endDate)} · {transportLabel(trip.transport)} ·{" "}
                                    {visitLabel(trip.visitCount)}
                                    {rowNotes ? ` · ${rowNotes}` : ""}
                                  </p>
                                  {safetySummaries[trip.id] && (
                                    <span className={`my-trips-safety-pill${safetySummaries[trip.id]!.hasHigh ? " is-high" : ""}`}>
                                      <AlertTriangle size={12} aria-hidden="true" />
                                      <span>
                                        {safetySummaries[trip.id]!.count} cảnh báo đường đèo gần lịch trình ({safetySummaries[trip.id]!.topTitle})
                                      </span>
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="my-trips-row-actions"
                                  style={{ position: "relative", zIndex: 10 }}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <TripFavoriteButton tripId={trip.id} isFavorite={trip.isFavorite} />
                                  {renderOverflow(trip)}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              );
            })
          )}
        </>
      )}
    </main>
  );
}


function tripDetailToPlannerDays(trip: TripDetail): PlannerDay[] {
  let globalIndex = 0;
  const allStopsWithCoords: {
    dayIndex: number;
    destinationId: string;
    coords: { latitude: number; longitude: number };
  }[] = [];

  for (const day of trip.days) {
    for (const visit of day.visits) {
      const coords = getDestinationCoordinates(
        visit.destination.name,
        visit.destination.area,
        visit.destination.latitude,
        visit.destination.longitude,
        globalIndex++
      );
      allStopsWithCoords.push({
        dayIndex: day.dayIndex,
        destinationId: visit.destination.id,
        coords,
      });
    }
  }

  return trip.days.map((day) => {
    const stops: PlannerStop[] = day.visits.map((visit) => {
      const thisIdx = allStopsWithCoords.findIndex(
        (s) => s.destinationId === visit.destination.id
      );
      const coords =
        thisIdx >= 0
          ? allStopsWithCoords[thisIdx]!.coords
          : getDestinationCoordinates(
            visit.destination.name,
            visit.destination.area,
            visit.destination.latitude,
            visit.destination.longitude
          );

      let inbound: TravelLeg | null = (visit as { inbound?: TravelLeg | null }).inbound ?? null;
      if (!inbound && thisIdx > 0) {
        const prev = allStopsWithCoords[thisIdx - 1]!;
        inbound = {
          fromDestinationId: prev.destinationId,
          toDestinationId: visit.destination.id,
          status: "INSUFFICIENT_DATA",
          reason: "UNAVAILABLE",
          durationSeconds: null,
          distanceMeters: null,
          provider: null,
        };
      }

      return {
        order: visit.order,
        destination: {
          id: visit.destination.id,
          name: cleanPlaceDisplayName(visit.destination.name) || visit.destination.name,
          description: cleanTravelerDisplay((visit.destination as { description?: string }).description),
          area: visit.destination.area,
          address: (visit.destination as { address?: string | null }).address ?? null,
          category: (visit.destination as { category?: string }).category ?? "Điểm tham quan",
          latitude: coords.latitude,
          longitude: coords.longitude,
          image: null,
        },
        arrivalMinute: visit.startMinute,
        departureMinute: visit.startMinute + visit.plannedDurationMinutes,
        visitDurationMinutes: visit.plannedDurationMinutes,
        scheduleState: "PLANNED",
        inbound,
        validationStatus: "PASS",
      };
    });

    return {
      day: day.dayIndex,
      date: day.localDate,
      stops,
      distanceMeters: null,
      travelSeconds: null,
    };
  });
}

export function TripDetailView({ trip, calendarEnabled = false }: { trip: TripDetail; calendarEnabled?: boolean }) {
  const router = useRouter();
  const statusLabel = groups.find((group) => group.status === trip.status)!.label;
  const [activeDayIndex, setActiveDayIndex] = useState<number | null>(null);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(null);
  const [focusSelection, setFocusSelection] = useState(false);
  const [mobileTab, setMobileTab] = useState<"itinerary" | "map">("itinerary");
  const [mobileMapSheetOpen, setMobileMapSheetOpen] = useState(false);
  const [journeyEditModalOpen, setJourneyEditModalOpen] = useState(false);
  const [isLegacyOptInMode, setIsLegacyOptInMode] = useState(false);
  const [preview, setPreview] = useState<{ target: PlacePreviewTarget; trigger: HTMLElement | null } | null>(null);
  const chosenLodgingByNight = useMemo(
    () => new globalThis.Map((trip.chosenLodgings ?? []).map(item => [item.nightIndex, item] as const)),
    [trip.chosenLodgings],
  );

  const isOwner = trip.role !== "MEMBER";
  const hasJourney = Boolean(trip.journey && trip.journey.journey.origin);
  const baseAccessLeg = useMemo(() => {
    if (!isOwner) return null;
    const accessPins = (trip.pinnedItems ?? []).filter(
      (item): item is Extract<PinnedItem, { kind: "ACCESS" }> => item.kind === "ACCESS",
    );
    return accessPins.at(-1)?.leg ?? null;
  }, [isOwner, trip.pinnedItems]);
  const [accessLegSelection, setAccessLegSelection] = useState<{ tripId: string; leg: AccessLegPart } | null>(null);
  const accessLeg = useMemo(() => {
    if (!baseAccessLeg) return null;
    if (accessLegSelection && accessLegSelection.tripId === trip.id) return accessLegSelection.leg;
    return baseAccessLeg;
  }, [baseAccessLeg, accessLegSelection, trip.id]);
  function handleSelectSavedTripTransport(selection: TransportOptionSelection) {
    if (!accessLeg) return;
    setAccessLegSelection({
      tripId: trip.id,
      leg: applyTransportSelectionToAccessLeg(accessLeg, selection),
    });
  }
  const outboundAccessSchedule = useMemo(
    () => (accessLeg ? buildAccessDirectionSchedule(accessLeg.outbound, "outbound") : null),
    [accessLeg],
  );
  const accessKm = useMemo(() => accessLegOutboundDistanceKm(accessLeg), [accessLeg]);
  const latestCostPin = useMemo(() => {
    if (!isOwner) return null;
    const costPins = (trip.pinnedItems ?? []).filter(
      (item): item is Extract<PinnedItem, { kind: "COST" }> => item.kind === "COST",
    );
    return costPins.at(-1) ?? null;
  }, [isOwner, trip.pinnedItems]);
  const costNeedsRecompute = useMemo(() => {
    if (!latestCostPin) return false;
    const currentFingerprint = journeyVisitFingerprint(
      trip.days.map((day) => ({
        dayIndex: day.dayIndex,
        visits: day.visits.map((visit) => ({
          destinationId: visit.destination.id,
          order: visit.order,
          startMinute: visit.startMinute,
          plannedDurationMinutes: visit.plannedDurationMinutes,
        })),
      })),
    );
    if (latestCostPin.visitFingerprint && latestCostPin.visitFingerprint !== currentFingerprint) {
      return true;
    }
    if (trip.journey && !trip.journey.plan) {
      return true;
    }
    const costSightseeingDays = latestCostPin.cost.sightseeingDays ?? latestCostPin.cost.days;
    if (costSightseeingDays !== trip.durationDays) {
      return true;
    }
    if (accessLeg) {
      if (latestCostPin.cost.accessLegId && accessLeg.id && latestCostPin.cost.accessLegId !== accessLeg.id) {
        return true;
      }
      if (
        !latestCostPin.cost.accessLegId &&
        !latestCostPin.cost.lines.some((line) => line.label === "Chặng tiếp cận (đi và về)")
      ) {
        return true;
      }
    }
    return false;
  }, [latestCostPin, trip.days, trip.durationDays, trip.journey, accessLeg]);
  const nonAccessPins = useMemo(
    () => (trip.pinnedItems ?? []).filter((item) => item.kind !== "ACCESS" && item.kind !== "COST"),
    [trip.pinnedItems],
  );

  const totalDestinations = trip.days.reduce((sum, d) => sum + d.visits.length, 0);

  const firstStop = trip.days.flatMap((d) => d.visits)[0] ?? null;
  const lastStop = trip.days.flatMap((d) => d.visits).at(-1) ?? null;
  const detailTitle = useMemo(
    () =>
      buildDataTripTitle({
        companionTitle: trip.companionTitle,
        homeCity: accessLeg?.homeCity ?? null,
        originLabel: trip.journey?.journey.origin?.label ?? null,
        hubName: accessLeg?.hubName ?? null,
        firstArea: firstStop?.destination.area ?? null,
        lastArea: lastStop?.destination.area ?? null,
        startDate: trip.startDate,
        endDate: trip.endDate,
        durationDays: trip.durationDays,
      }),
    [
      trip.companionTitle,
      accessLeg?.homeCity,
      trip.journey?.journey.origin?.label,
      firstStop?.destination.area,
      lastStop?.destination.area,
      trip.startDate,
      trip.endDate,
      trip.durationDays,
    ],
  );

  const routeStripDays = useMemo(() => {
    const legDistanceByDay = new globalThis.Map<number, number>();
    for (const leg of trip.journey?.plan?.legs ?? []) {
      if (leg.route.distanceMeters != null && leg.route.distanceMeters > 0) {
        legDistanceByDay.set(leg.day, (legDistanceByDay.get(leg.day) ?? 0) + leg.route.distanceMeters / 1000);
      }
    }
    return trip.days.map((day) => {
      let km = legDistanceByDay.get(day.dayIndex) ?? 0;
      if (km === 0) {
        for (const visit of day.visits) {
          if (visit.inbound?.distanceMeters && visit.inbound.distanceMeters > 0) {
            km += visit.inbound.distanceMeters / 1000;
          }
        }
      }
      return {
        dayIndex: day.dayIndex,
        stopCount: day.visits.length,
        distanceKm: km > 0 ? km : null,
      };
    });
  }, [trip.days, trip.journey?.plan?.legs]);

  const totalKm = useMemo(() => {
    const planMeters = trip.journey?.plan?.totals.distanceMeters;
    if (typeof planMeters === "number" && planMeters > 0) return Math.round(planMeters / 1000);
    const sum = routeStripDays.reduce((acc, d) => acc + (d.distanceKm ?? 0), 0);
    return sum > 0 ? Math.round(sum) : null;
  }, [trip.journey?.plan?.totals.distanceMeters, routeStripDays]);

  const daysUntil = trip.status === "UPCOMING" ? daysUntilTrip(trip.startDate) : null;
  const kmText =
    totalKm !== null && accessKm !== null
      ? `${totalKm.toLocaleString("vi-VN")} km trong Hà Giang · ~${accessKm.toLocaleString("vi-VN")} km chặng đi`
      : totalKm !== null
        ? `${totalKm.toLocaleString("vi-VN")} km`
        : accessKm !== null
          ? `~${accessKm.toLocaleString("vi-VN")} km chặng đi`
          : null;
  const metaParts = [
    accessLeg?.travelers ? `${accessLeg.travelers} người` : null,
    transportLabel(trip.transport),
    visitLabel(trip.visitCount),
    kmText,
    daysUntil !== null ? `còn ${daysUntil} ngày` : statusLabel,
  ].filter(Boolean);

  const heroFallback = firstStop
    ? getDestinationVisual(cleanPlaceDisplayName(firstStop.destination.name) || firstStop.destination.name, firstStop.destination.area)
    : { src: getTripHeroImage(trip.durationDays, 0), alt: detailTitle };
  const heroImageUrl = firstStop?.destination.image?.url ?? heroFallback.src;
  const heroImageAlt = cleanTravelerDisplay(firstStop?.destination.image?.alt) || heroFallback.alt;

  const plannerDays = useMemo(() => tripDetailToPlannerDays(trip), [trip]);
  const activePlannerDay = useMemo(() => {
    if (plannerDays.length === 0) {
      return { day: 1, date: trip.startDate, stops: [], distanceMeters: null, travelSeconds: null };
    }
    if (activeDayIndex === null) return plannerDays[0]!;
    return plannerDays.find((d) => d.day === activeDayIndex) ?? plannerDays[0]!;
  }, [plannerDays, activeDayIndex]);

  const handleSelectDestination = (id: string) => {
    setSelectedDestinationId(id);
    setFocusSelection(true);
    if (id) {
      const el = document.getElementById(`trip-visit-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  };

  const handleJumpToDay = (dayIndex: number) => {
    const nextDay = activeDayIndex === dayIndex ? null : dayIndex;
    setActiveDayIndex(nextDay);
    if (nextDay !== null) {
      const targetDay = trip.days.find((d) => d.dayIndex === nextDay);
      const firstStopOfDay = targetDay?.visits[0];
      if (firstStopOfDay) {
        setSelectedDestinationId(firstStopOfDay.destination.id);
        setFocusSelection(true);
      }
      const el = document.getElementById(`trip-day-${nextDay}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <main className="my-trips-page my-trips-detail" lang="vi">
      {/* Mobile top bar (design §4.2): ← · "Chuyến đi" · ⋯ */}
      <div className="my-trips-mobile-topbar">
        <Link
          className={travelerButtonClassName({ variant: "icon", size: "md" })}
          prefetch={false}
          href={"/trips" as Route}
          aria-label="Quay lại Chuyến đi của tôi"
        >
          <ArrowLeft size={18} aria-hidden="true" />
        </Link>
        <span className="my-trips-mobile-topbar-title">Chuyến đi</span>
        <details className="tv-overflow-menu">
          <summary
            className={travelerButtonClassName({ variant: "icon", size: "md" })}
            aria-label="Thao tác khác"
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </summary>
          <div className="tv-overflow-menu-panel">
            {isOwner && trip.status !== "COMPLETED" && (
              <Link className="tv-overflow-item" href={`/trips/${trip.id}/edit` as Route}>
                <Pencil size={15} aria-hidden="true" />
                <span>Chỉnh sửa hành trình</span>
              </Link>
            )}
            {isOwner && trip.status === "UPCOMING" && (
              <button
                type="button"
                className="tv-overflow-item"
                onClick={() => {
                  setIsLegacyOptInMode(!hasJourney);
                  setJourneyEditModalOpen(true);
                }}
              >
                <MapPin size={15} aria-hidden="true" />
                <span>{hasJourney ? "Đổi nơi xuất phát" : "Bổ sung nơi xuất phát"}</span>
              </button>
            )}
            {isOwner && trip.publicationId ? (
              <>
                <Link className="tv-overflow-item" href={`/trip-companions/${trip.publicationId}/group` as Route}>
                  <Users size={15} aria-hidden="true" />
                  <span>Vào nhóm đồng hành</span>
                </Link>
                {trip.status !== "COMPLETED" && (
                  <Link className="tv-overflow-item" href={`/trip-companions/${trip.publicationId}/manage` as Route}>
                    <Settings size={15} aria-hidden="true" />
                    <span>Quản lý tuyển</span>
                  </Link>
                )}
              </>
            ) : isOwner && trip.status !== "COMPLETED" ? (
              <Link className="tv-overflow-item" href={`/trips/${trip.id}/publication` as Route}>
                <Users size={15} aria-hidden="true" />
                <span>Tìm bạn đồng hành</span>
              </Link>
            ) : null}
            {calendarEnabled && (
              <a
                className="tv-overflow-item"
                href={"/api/trips/" + encodeURIComponent(trip.id) + "/calendar"}
                download
              >
                <Calendar size={15} aria-hidden="true" />
                <span>Thêm vào lịch (.ics)</span>
              </a>
            )}
          </div>
        </details>
      </div>

      {/* Desktop back navigation */}
      <div className="my-trips-back-row">
        <Link className="my-trips-back" prefetch={false} href={"/trips" as Route}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Quay lại Chuyến đi của tôi</span>
        </Link>
      </div>

      {/* Mobile 16:9 hero photo of the first stop (design §4.2) */}
      <div className="my-trips-mobile-hero">
        <img src={heroImageUrl} alt={heroImageAlt} loading="eager" />
      </div>

      {/* Slim editorial header (design §4.2, slim C13-C14) */}
      <header className="my-trips-detail-header" aria-labelledby="trip-detail-title">
        <div className="my-trips-detail-title-row">
          <h1 id="trip-detail-title" className="my-trips-detail-title">
            {detailTitle}
          </h1>
          {trip.role === "MEMBER" && (
            <span className="my-trips-role-badge">
              <Users size={12} aria-hidden="true" />
              <span>Thành viên đoàn {trip.hostName ? `của ${trip.hostName}` : ""}</span>
            </span>
          )}
        </div>

        <p className="my-trips-detail-meta">{metaParts.join(" · ")}</p>

        <div className="my-trips-detail-actions">
          {trip.role === "MEMBER" ? (
            trip.publicationId && (
              <Link
                className={travelerButtonClassName({
                  variant: "primary",
                  size: "md",
                  className: "my-trips-desktop-primary is-member-open",
                })}
                href={`/trip-companions/${trip.publicationId}/group` as Route}
              >
                <Users size={15} aria-hidden="true" />
                <span>Vào nhóm đồng hành</span>
              </Link>
            )
          ) : (
            <>
              {trip.status !== "COMPLETED" && (
                <Link
                  className={travelerButtonClassName({
                    variant: "primary",
                    size: "md",
                    className: "my-trips-desktop-primary my-trips-in-trip-btn",
                  })}
                  href={`/trips/${trip.id}/in-trip` as Route}
                  aria-label="Hỏi trợ lý · Trợ lý trong chuyến đi"
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>Hỏi trợ lý</span>
                </Link>
              )}

              {trip.status !== "COMPLETED" && (
                <Link
                  className={travelerButtonClassName({ variant: "text", size: "md", className: "my-trips-edit-action" })}
                  href={`/trips/${trip.id}/edit` as Route}
                  aria-label="Chỉnh sửa hành trình"
                >
                  <Pencil size={15} aria-hidden="true" />
                  <span>Chỉnh sửa hành trình</span>
                </Link>
              )}

              {trip.status === "UPCOMING" && (
                <button
                  type="button"
                  className={travelerButtonClassName({ variant: "text", size: "md", className: "my-trips-origin-action" })}
                  onClick={() => {
                    setIsLegacyOptInMode(!hasJourney);
                    setJourneyEditModalOpen(true);
                  }}
                >
                  {hasJourney ? <MapPin size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                  <span>{hasJourney ? "Đổi nơi xuất phát" : "Bổ sung nơi xuất phát"}</span>
                </button>
              )}

              {trip.publicationId ? (
                <Link
                  className={travelerButtonClassName({ variant: "text", size: "md", className: "my-trips-companion-action" })}
                  href={`/trip-companions/${trip.publicationId}/group` as Route}
                >
                  <Users size={15} aria-hidden="true" />
                  <span>Vào nhóm đồng hành</span>
                </Link>
              ) : trip.status !== "COMPLETED" ? (
                <Link
                  className={travelerButtonClassName({ variant: "text", size: "md", className: "my-trips-companion-action" })}
                  href={`/trips/${trip.id}/publication` as Route}
                >
                  <Users size={15} aria-hidden="true" />
                  <span>Tìm bạn đồng hành</span>
                </Link>
              ) : null}
            </>
          )}

          <TripFavoriteButton tripId={trip.id} isFavorite={trip.isFavorite} />

          <details className="tv-overflow-menu" data-testid="trip-detail-overflow-menu">
            <summary
              className={travelerButtonClassName({ variant: "icon", size: "md" })}
              aria-label="Thêm thao tác chuyến đi"
            >
              <MoreHorizontal size={18} aria-hidden="true" />
            </summary>
            <div className="tv-overflow-menu-panel">
              {isOwner && trip.publicationId && trip.status !== "COMPLETED" && (
                <Link className="tv-overflow-item" href={`/trip-companions/${trip.publicationId}/manage` as Route}>
                  <Settings size={15} aria-hidden="true" />
                  <span>Quản lý tuyển</span>
                </Link>
              )}
              {calendarEnabled && (
                <div className="tv-overflow-calendar">
                  <a
                    className="tv-overflow-item"
                    href={"/api/trips/" + encodeURIComponent(trip.id) + "/calendar"}
                    download
                    aria-describedby="trip-calendar-help"
                  >
                    <Calendar size={15} aria-hidden="true" />
                    <span>Thêm vào lịch (.ics)</span>
                  </a>
                  <p id="trip-calendar-help" className="tv-overflow-help">
                    Tải file .ics, mở bằng Google Calendar, Apple Calendar hoặc Outlook.
                  </p>
                </div>
              )}
              {isOwner && (
                <TripManagementActions
                  trip={trip}
                  onConfirmed={(change) => {
                    if ("deleted" in change) {
                      router.push("/trips" as Route);
                    } else {
                      router.refresh();
                    }
                  }}
                />
              )}
            </div>
          </details>
        </div>

        {routeStripDays.length > 0 && (
          <RouteStrip
            days={routeStripDays}
            activeDayIndex={activeDayIndex}
            onSelectDay={handleJumpToDay}
          />
        )}

        {/* Screen-reader fallback meta */}
        <div className="sr-only" aria-hidden="true">
          <span>{dateLabel(trip.startDate)} – {dateLabel(trip.endDate)}</span>
          <span>{trip.durationDays} ngày</span>
          <span>{transportLabel(trip.transport)}</span>
          <span>{visitLabel(trip.visitCount)}</span>
        </div>
      </header>

      <TripSafetyBanner
        tripId={trip.id}
        showReportButton={trip.status !== "COMPLETED"}
        publicationId={trip.publicationId ?? null}
      />

      {trip.unchecked && trip.unchecked.items.length > 0 && (
        <section className="my-trips-unchecked" data-testid="trip-unchecked-section" aria-label="Các mục chưa kiểm">
          <p><strong>Chưa kiểm</strong>: hành trình này được lưu kèm các mục KLTN chưa kiểm tra được (không được tính là đã đạt)
            {trip.unchecked.confirmedAt ? `, bạn đã xác nhận lúc ${new Date(trip.unchecked.confirmedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}` : ""}.</p>
          <ul>
            {trip.unchecked.items.map((item) => (
              <li key={`${item.check}|${item.reasonCode}|${item.placeId}`}>
                {cleanPlaceDisplayName(trip.days.flatMap((d) => d.visits).find((v) => v.destination.id === item.placeId)?.destination.name ?? "") || "Địa điểm ngoài danh mục"} — {uncheckedItemLabel(item)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Journey Overview Card (for Owner when journey exists) */}
      {hasJourney && trip.journey && (
        <section className="my-trips-journey-banner" data-testid="trip-saved-journey-section" aria-label="Điểm xuất phát hành trình">
          <div className="my-trips-journey-header">
            <div className="flex items-center gap-2">
              <Home size={18} className="text-primary" aria-hidden="true" />
              <h2 className="font-semibold text-base">Điểm xuất phát hành trình</h2>
              <span className="my-trips-badge my-trips-badge-upcoming">Riêng tư</span>
            </div>
            {trip.status === "UPCOMING" && isOwner && (
              <button
                type="button"
                className="my-trips-journey-edit-btn text-xs font-medium text-primary hover:underline flex items-center gap-1"
                onClick={() => {
                  setIsLegacyOptInMode(false);
                  setJourneyEditModalOpen(true);
                }}
              >
                <Pencil size={13} aria-hidden="true" />
                <span>Thay đổi</span>
              </button>
            )}
          </div>

          {trip.journey.journey.origin && (
            <div className="my-trips-journey-body mt-2">
              <div className="font-medium text-foreground text-sm">
                {trip.journey.journey.origin.label}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Tọa độ riêng tư: ({trip.journey.journey.origin.latitude.toFixed(5)}, {trip.journey.journey.origin.longitude.toFixed(5)})
              </div>

              <div className="my-trips-journey-times mt-3 grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground text-xs block">Khởi hành Ngày 1:</span>
                  <strong>{formatMinuteLabel(trip.journey.journey.departureMinute)}</strong>
                </div>
                {trip.journey.journey.wayToHaGiang && (
                  <div>
                    <span className="text-muted-foreground text-xs block">Cách lên Hà Giang:</span>
                    <strong>{WAY_TO_HA_GIANG_LABELS[trip.journey.journey.wayToHaGiang]}</strong>
                  </div>
                )}
              </div>

              {trip.journey.plan ? (
                <div className="my-trips-journey-plan mt-3 pt-3 border-t border-border/50 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {trip.journey.plan.totals.drivingSeconds != null && (
                      <span>
                        Chạy xe: <strong>{durationText(Math.ceil(trip.journey.plan.totals.drivingSeconds / 60))}</strong>
                      </span>
                    )}
                    {trip.journey.plan.totals.restMinutes != null && (
                      <span>
                        Nghỉ ven đường: <strong>+{trip.journey.plan.totals.restMinutes} phút</strong>
                      </span>
                    )}
                    {trip.journey.plan.totals.distanceMeters != null && (
                      <span>
                        Quãng đường:{" "}
                        <strong>
                          {(trip.journey.plan.totals.distanceMeters / 1000).toLocaleString("vi-VN", {
                            maximumFractionDigits: 1,
                          })}{" "}
                          km
                        </strong>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5 italic">
                    * Lịch trình chưa bao gồm thời gian nhận/trả phòng lưu trú (homestay/khách sạn).
                  </p>
                </div>
              ) : (
                <p className="text-xs text-amber-600 mt-2">
                  Kế hoạch di chuyển chi tiết cần được cập nhật lại do các điểm dừng đã thay đổi.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {isOwner && (
        <TripCostEstimateSection
          costPin={latestCostPin}
          needsRecompute={costNeedsRecompute}
          headingLevel={2}
        />
      )}

      {isOwner && nonAccessPins.length > 0 && <TripPinnedSection items={nonAccessPins} headingLevel={2} />}

      {/* Legacy Trip Disclosure Banner (for Owner when journey does not exist) */}
      {isOwner && !hasJourney && (
        <section className="my-trips-legacy-banner" data-testid="legacy-trip-disclosure" aria-label="Thông báo hành trình tiêu chuẩn cũ">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="text-sm text-muted-foreground">
              <strong>Lưu ý:</strong> Chuyến đi này được lập theo chuẩn cũ chưa có nơi xuất phát và thời gian di chuyển đi/về.
            </div>
            {trip.status === "UPCOMING" && (
              <button
                type="button"
                className="my-trips-action my-trips-legacy-optin-btn"
                onClick={() => {
                  setIsLegacyOptInMode(true);
                  setJourneyEditModalOpen(true);
                }}
              >
                <Plus size={14} className="mr-1" aria-hidden="true" />
                <span>Bổ sung nơi xuất phát</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Interactive Day Switcher Tabs (ADR-66 §1: unified Day 1..N, no separate outside travel tabs) */}
      {trip.days.length > 1 && (
        <TravelerDayTabs
          sticky
          useTabRole={false}
          className="my-trips-day-tabs"
          ariaLabel="Điều hướng các ngày trong chuyến đi"
          activeId={activeDayIndex === null ? "all" : `day-${activeDayIndex}`}
          tabs={[
            { id: "all", label: "Tất cả", count: trip.days.length, kind: "all" } satisfies TravelerDayTabItem,
            ...trip.days.map(
              (day): TravelerDayTabItem => ({
                id: `day-${day.dayIndex}`,
                label: `Ngày ${day.dayIndex}`,
                count: day.visits.length,
                dayNumber: day.dayIndex,
                date: day.localDate,
                kind: "trip",
              }),
            ),
          ]}
          onSelect={(id) => {
            if (id === "all") {
              setActiveDayIndex(null);
              setSelectedDestinationId(null);
              return;
            }
            const dayNumber = Number(id.replace("day-", ""));
            const targetDay = trip.days.find((d) => d.dayIndex === dayNumber);
            if (!targetDay) return;
            setActiveDayIndex(targetDay.dayIndex);
            const firstStop = targetDay.visits[0];
            if (firstStop) {
              setSelectedDestinationId(firstStop.destination.id);
              setFocusSelection(true);
            }
            const el = document.getElementById(`trip-day-${targetDay.dayIndex}`);
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "start" });
            }
          }}
        />
      )}

      {/* Mobile Tab Toggle between Itinerary and Map */}
      <div className="my-trips-mobile-toggle" role="tablist" aria-label="Chuyển chế độ xem">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "itinerary"}
          className={`my-trips-mobile-tab-btn ${mobileTab === "itinerary" ? "is-active" : ""}`}
          onClick={() => setMobileTab("itinerary")}
        >
          <Calendar size={15} aria-hidden="true" />
          <span>Lịch trình</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "map"}
          className={`my-trips-mobile-tab-btn ${mobileTab === "map" ? "is-active" : ""}`}
          onClick={() => setMobileTab("map")}
        >
          <Map size={15} aria-hidden="true" />
          <span>Bản đồ ({totalDestinations})</span>
        </button>
      </div>

      {/* 2-Column Desktop Grid: Left Itinerary Timeline, Right Sticky Interactive Map */}
      <div className={`my-trips-main-grid my-trips-view-${mobileTab}`}>
        {/* Left Column: Itinerary Timeline */}
        <div className="my-trips-timeline-column">
          <section className="my-trips-itinerary" aria-label="Hành trình đã lưu">
            <TripWeatherProvider days={plannerDays} journeyPlan={trip.journey?.plan}>
            <div className="my-trips-days">
              {trip.days.map((day) => {
                const isDimmed = activeDayIndex !== null && activeDayIndex !== day.dayIndex;
                const chosen = chosenLodgingByNight.get(day.dayIndex);
                const nearbyForDay = (trip.nearbySuggestions ?? []).filter(
                  item => item.dayIndex === day.dayIndex && item.kind === "ACTIVITY",
                );
                const eveningForDay = (trip.nearbySuggestions ?? []).filter(
                  item => item.dayIndex === day.dayIndex && item.kind === "EVENING",
                );
                const nextDay = trip.days.find((item) => item.dayIndex === day.dayIndex + 1);
                const lastVisit = day.visits.at(-1);
                const lastDeparture = lastVisit ? lastVisit.startMinute + lastVisit.plannedDurationMinutes : null;
                const nightText = lastDeparture !== null && trip.journey?.plan && nextDay ? nightRestText(lastDeparture) : null;
                const overnightStay = trip.journey?.plan?.overnightStays?.find(
                  (stay) => stay.day === day.dayIndex,
                );
                const checkinPresentation =
                  day.dayIndex < trip.days.length
                    ? resolveOvernightCheckinPresentation({
                        overnightStay,
                        lastStop: lastVisit?.destination
                          ? {
                              area: lastVisit.destination.area,
                              name: lastVisit.destination.name,
                              latitude: lastVisit.destination.latitude,
                              longitude: lastVisit.destination.longitude,
                            }
                          : null,
                        transport: trip.transport,
                      })
                    : { area: null, estimatedCheckinTravelMinutes: null, checkinRouteSummary: null };
                const dayHasOutboundOnly =
                  day.dayIndex === 1 &&
                  day.visits.length === 0 &&
                  Boolean(trip.journey?.plan?.legs.some((leg) => leg.day === 1 && leg.kind === "OUTBOUND"));
                const canonicalOvernightArea =
                  overnightStay?.area ??
                  checkinPresentation.area ??
                  (dayHasOutboundOnly ? "TP Hà Giang" : null);
                const eveningPlan = buildDayEveningPlan({
                  dayIndex: day.dayIndex,
                  totalDays: trip.days.length,
                  overnightAreaOverride: canonicalOvernightArea,
                  lastStopArea: lastVisit?.destination.area,
                  lastStopName: lastVisit?.destination.name,
                  lastStopAddress: (lastVisit?.destination as { address?: string | null } | undefined)?.address ?? null,
                  lastStopLatitude: lastVisit?.destination.latitude ?? null,
                  lastStopLongitude: lastVisit?.destination.longitude ?? null,
                  chosenLodging: chosen
                    ? {
                        name: chosen.name,
                        previewTarget: { kind: "GOOGLE_PLACE", name: chosen.name, placeId: chosen.placeId },
                      }
                    : null,
                  eveningPlaces: eveningForDay.map((item) => ({
                    key: `${item.slot}|${item.placeId}`,
                    name: item.name,
                    distanceKm: item.distanceKm,
                    previewTarget: { kind: "GOOGLE_PLACE", name: item.name, placeId: item.placeId },
                  })),
                });

                const { nearbyByStopOrder, freeTimeSuggestions } = splitTripNearbyBySlot(
                  nearbyForDay,
                  day.visits.map((v) => ({ order: v.order })),
                  (item) => ({
                    key: `${item.slot}|${item.placeId}`,
                    name: item.name,
                    distanceKm: item.distanceKm,
                    previewTarget: { kind: "GOOGLE_PLACE", name: item.name, placeId: item.placeId },
                  }),
                );

                const dayTransferLegs = (trip.journey?.plan?.legs ?? []).filter(
                  (leg) => leg.day === day.dayIndex && leg.kind === "TRANSFER",
                );
                let dayVerifiedDistance = 0;
                let dayVerifiedSeconds = 0;
                let dayHasAnyStopLeg = false;
                let dayAllLegsVerified = true;

                const stops: DayTimelineStop[] = day.visits.map((visit, visitIndex) => {
                  const nextVisit = day.visits[visitIndex + 1];
                  const prevVisit = visitIndex > 0 ? day.visits[visitIndex - 1] : null;
                  const departure = visit.startMinute + visit.plannedDurationMinutes;
                  const lunch = nextVisit ? lunchBreakAfter(trip.journey?.plan, nextVisit.destination.id, departure, nextVisit.startMinute) : null;
                  const stopNearby = nearbyByStopOrder.get(visit.order);
                  const inboundTransferLeg =
                    visitIndex > 0 || day.dayIndex > 1
                      ? dayTransferLegs.find(
                          (leg) =>
                            leg.to.kind === "ATTRACTION" &&
                            leg.to.destinationId === visit.destination.id &&
                            (!prevVisit || leg.from.kind !== "ATTRACTION" || leg.from.destinationId === prevVisit.destination.id),
                        ) ?? null
                      : null;
                  const legRoute = inboundTransferLeg?.route ?? visit.inbound ?? null;
                  const prevDeparture = prevVisit ? prevVisit.startMinute + prevVisit.plannedDurationMinutes : null;
                  const lunchBefore = prevVisit && prevDeparture !== null
                    ? lunchBreakAfter(trip.journey?.plan, visit.destination.id, prevDeparture, visit.startMinute)
                    : null;
                  const legDepartMinute = lunchBefore
                    ? lunchBefore.to
                    : prevDeparture !== null
                      ? prevDeparture
                      : inboundTransferLeg?.startMinute ?? MORNING_DEPARTURE_MINUTE;
                  const prevArrivalGap =
                    prevVisit != null
                      ? visit.startMinute - (inboundTransferLeg?.endMinute ?? prevDeparture!)
                      : 0;
                  const gapBreakdown =
                    legRoute?.status === "VERIFIED" && legRoute.durationSeconds != null
                      ? resolveLegGapBreakdown({
                          transport: trip.transport,
                          durationSeconds: legRoute.durationSeconds,
                          restMinutes: inboundTransferLeg?.restMinutes ?? 0,
                          departMinute: legDepartMinute,
                          arrivalMinute: visit.startMinute,
                        })
                      : { photoMinutes: 0, waitMinutes: 0 };
                  const hasInboundLeg = visitIndex > 0 || inboundTransferLeg !== null || (day.dayIndex > 1 && visit.inbound != null && prevArrivalGap >= 0);
                  const travelFromPrevious = hasInboundLeg
                    ? buildDayTimelineTravelLeg({
                        transport: trip.transport,
                        route: legRoute,
                        restMinutes: inboundTransferLeg?.restMinutes ?? 0,
                        photoMinutes: gapBreakdown.photoMinutes,
                        waitMinutes: gapBreakdown.waitMinutes,
                      })
                    : null;
                  if (travelFromPrevious) {
                    dayHasAnyStopLeg = true;
                    if (travelFromPrevious.verified && legRoute?.distanceMeters != null && legRoute.durationSeconds != null) {
                      dayVerifiedDistance += legRoute.distanceMeters;
                      dayVerifiedSeconds += legRoute.durationSeconds;
                    } else {
                      dayAllLegsVerified = false;
                    }
                  }
                  return {
                    id: visit.id,
                    destinationId: visit.destination.id,
                    order: visit.order,
                    name: visit.destination.name,
                    area: visit.destination.area,
                    category: (visit.destination as { category?: string }).category ?? null,
                    startMinute: visit.startMinute,
                    durationMinutes: visit.plannedDurationMinutes,
                    image: visit.destination.image,
                    href: visit.destination.availability === "AVAILABLE" && !visit.destination.external
                      ? `/destinations/${visit.destination.id}`
                      : null,
                    external: Boolean(visit.destination.external),
                    unavailable: visit.destination.availability === "UNAVAILABLE",
                    weatherSlot: <StopWeather day={day.dayIndex} destinationId={visit.destination.id} />,
                    travelFromPrevious,
                    nearbyAfter: stopNearby && stopNearby.length > 0 ? stopNearby : undefined,
                    lunchAfter: lunch ? { fromMinute: lunch.from, toMinute: lunch.to, durationMinutes: 60 } : null,
                  };
                });

                const estimatedCheckinTravelMinutes =
                  eveningPlan || (day.dayIndex < trip.days.length && lastVisit)
                    ? checkinPresentation.estimatedCheckinTravelMinutes
                    : null;
                const checkinRouteSummary =
                  eveningPlan || (day.dayIndex < trip.days.length && lastVisit)
                    ? checkinPresentation.checkinRouteSummary
                    : null;

                const tripStopNamesById: Record<string, string> = {};
                for (const tripDay of trip.days) {
                  for (const visit of tripDay.visits) {
                    tripStopNamesById[visit.destination.id] = visit.destination.name;
                  }
                }
                const prevTripDay = trip.days.find((item) => item.dayIndex === day.dayIndex - 1);
                const previousOvernightArea = resolvePreviousOvernightArea({
                  dayIndex: day.dayIndex,
                  overnightStays: trip.journey?.plan?.overnightStays,
                  previousDays: trip.days.map((d) => ({
                    dayIndex: d.dayIndex,
                    lastStop: d.visits.at(-1)?.destination
                      ? {
                          area: d.visits.at(-1)!.destination.area,
                          name: d.visits.at(-1)!.destination.name,
                          latitude: d.visits.at(-1)!.destination.latitude,
                          longitude: d.visits.at(-1)!.destination.longitude,
                        }
                      : null,
                  })),
                });
                const hasAccessLeg = Boolean(accessLeg);
                const cleanOriginLabel =
                  formatTravelerOriginLabel(trip.journey?.journey.origin?.label, hasAccessLeg) ||
                  trip.journey?.journey.origin?.label;
                const previousDayOutboundOnly = Boolean(
                  prevTripDay
                  && prevTripDay.visits.length === 0
                  && (
                    trip.journey?.plan?.legs.some((l) => l.day === prevTripDay.dayIndex && l.kind === "OUTBOUND")
                    || (prevTripDay.dayIndex === 1 && Boolean(trip.journey?.journey.origin))
                  ),
                );
                const routeLabel = resolveDayRouteLabel({
                  dayIndex: day.dayIndex,
                  originLabel: cleanOriginLabel,
                  previousOvernightArea,
                  previousDayOutboundOnly,
                  overnightArea: canonicalOvernightArea ?? eveningPlan?.overnightArea ?? null,
                  stops,
                  previousDayStops: (prevTripDay?.visits ?? []).map((visit) => ({
                    destinationId: visit.destination.id,
                    name: visit.destination.name,
                  })),
                  legs: trip.journey?.plan?.legs,
                  stopNamesById: tripStopNamesById,
                });
                const outboundPlanLeg = trip.journey?.plan?.legs.find((l) => l.kind === "OUTBOUND");
                const returnPlanLeg = trip.journey?.plan?.legs.find((l) => l.kind === "RETURN");
                for (const boundaryLeg of [outboundPlanLeg, returnPlanLeg]) {
                  if (!boundaryLeg || boundaryLeg.day !== day.dayIndex) continue;
                  dayHasAnyStopLeg = true;
                  if (
                    boundaryLeg.route.status === "VERIFIED"
                    && boundaryLeg.route.distanceMeters != null
                    && boundaryLeg.route.durationSeconds != null
                  ) {
                    dayVerifiedDistance += boundaryLeg.route.distanceMeters;
                    dayVerifiedSeconds += boundaryLeg.route.durationSeconds;
                  } else {
                    dayAllLegsVerified = false;
                  }
                }
                const firstDayStopName =
                  cleanPlaceDisplayName(stops[0]?.name ?? "")
                  || stops[0]?.name
                  || (day.dayIndex === 1 && trip.days[1]?.visits[0]
                    ? cleanPlaceDisplayName(trip.days[1].visits[0].destination.name) || trip.days[1].visits[0].destination.name
                    : null);
                const lastDayStopName =
                  cleanPlaceDisplayName(stops.at(-1)?.name ?? "")
                  || stops.at(-1)?.name
                  || previousOvernightArea
                  || null;

                const returnOnlyStart = travelOnlyReturnStartMinute(trip.journey?.plan?.legs, day.dayIndex, trip.days.length, day.visits.length);

                const accessLegEndMinute = (() => {
                  const label = outboundAccessSchedule?.endClockLabel;
                  if (!label) return null;
                  const m = /^(\d{2}):(\d{2})/.exec(label);
                  if (!m) return null;
                  return Number(m[1]) * 60 + Number(m[2]) + (outboundAccessSchedule?.endsNextDay ? 1440 : 0);
                })();
                const ownOutboundArrival =
                  outboundPlanLeg?.endMinute
                  ?? (
                    trip.journey?.journey.departureMinute != null
                    && outboundPlanLeg?.route.status === "VERIFIED"
                    && outboundPlanLeg.route.durationSeconds != null
                      ? trip.journey.journey.departureMinute
                        + Math.ceil(outboundPlanLeg.route.durationSeconds / 60)
                        + (outboundPlanLeg.restMinutes ?? 0)
                      : null
                  );
                const day1ArrivalGuard = resolveDay1ArrivalGuard({
                  dayIndex: day.dayIndex,
                  stopsCount: day.visits.length,
                  outboundDepartPriorEvening: Boolean(trip.journey?.journey.outboundDepartPriorEvening),
                  ownVehicleArrivalMinute: ownOutboundArrival,
                  accessLegEndsNextDay: Boolean(outboundAccessSchedule?.endsNextDay),
                  accessLegEndMinute,
                  hasAccessLeg,
                  firstSightseeingDay: trip.days.find((d) => d.visits.length > 0)?.dayIndex ?? 2,
                  hubLabel: "TP Hà Giang",
                });
                const guardedEveningPlan = day1ArrivalGuard.hideCheckin
                  ? null
                  : eveningPlan && day1ArrivalGuard.hideDinner
                    ? { ...eveningPlan, hideDinner: true }
                    : eveningPlan;
                const timelineDay: DayTimelineDay = {
                  dayIndex: day.dayIndex,
                  localDate: day.localDate,
                  routeLabel,
                  totalDistanceMeters: !day1ArrivalGuard.isCrossMidnightTravelOnly && dayHasAnyStopLeg && dayAllLegsVerified && dayVerifiedDistance > 0 ? dayVerifiedDistance : null,
                  totalTravelSeconds: !day1ArrivalGuard.isCrossMidnightTravelOnly && dayHasAnyStopLeg && dayAllLegsVerified && dayVerifiedDistance > 0 ? dayVerifiedSeconds : null,
                  sunSlot: <DaySun day={day.dayIndex} />,
                  departureCard:
                    day.dayIndex === 1 && trip.journey?.journey.origin ? (
                      <ItineraryOriginDepartureCard
                        originLabel={cleanOriginLabel ?? trip.journey.journey.origin.label}
                        destinationLabel={firstDayStopName}
                        startMinute={trip.journey.journey.departureMinute ?? null}
                        outboundLeg={
                          outboundPlanLeg
                            ? {
                                route: outboundPlanLeg.route,
                                restMinutes: outboundPlanLeg.restMinutes,
                              }
                            : undefined
                        }
                        showArrivalPrep={shouldShowHaGiangArrivalPrep({
                          originLabel: trip.journey.journey.origin.label,
                          outboundDistanceMeters: outboundPlanLeg?.route.distanceMeters,
                          hasAccessLeg,
                        })}
                        hasAccessLeg={hasAccessLeg}
                        departDate={day.localDate ?? trip.startDate ?? null}
                        departPriorEvening={Boolean(trip.journey.journey.outboundDepartPriorEvening)}
                        destinationOutsideHaGiangCity={isDestinationOutsideHaGiangCity(day.visits[0]?.destination)}
                      />
                    ) : day.dayIndex > 1 && previousOvernightArea && (day.visits.length > 0 || returnOnlyStart !== null) ? (
                      <ItineraryDayDepartureCard
                        fromLabel={previousOvernightArea}
                        destinationLabel={firstDayStopName}
                        startMinute={returnOnlyStart ?? dayDepartureMinute(trip.journey?.plan?.legs, day.dayIndex, day.visits[0]?.destination.id)}
                      />
                    ) : undefined,
                  breakfast:
                    day.dayIndex > 1 && trip.journey?.plan && day.visits.length > 0
                      ? {
                          minute: MORNING_DEPARTURE_MINUTE - BREAKFAST_MINUTES,
                          durationMinutes: BREAKFAST_MINUTES,
                          text: breakfastText(),
                        }
                      : null,
                  stops,
                  nightRest: nightText ? { startMinute: lastDeparture, text: nightText } : null,
                  returnCard:
                    day.dayIndex === trip.days.length && trip.journey?.journey.origin ? (
                      <ItineraryOriginReturnCard
                        originLabel={cleanOriginLabel ?? trip.journey.journey.origin.label}
                        fromLabel={lastDayStopName}
                        endMinute={returnPlanLeg?.endMinute ?? null}
                        startMinute={returnOnlyStart !== null && previousOvernightArea ? null : returnPlanLeg?.startMinute ?? null}
                        travelOnlyDay={returnOnlyStart !== null}
                        returnLeg={
                          returnPlanLeg
                            ? {
                                route: returnPlanLeg.route,
                                restMinutes: returnPlanLeg.restMinutes,
                              }
                            : undefined
                        }
                      />
                    ) : undefined,
                  chosenLodging: !day1ArrivalGuard.hideCheckin && day.dayIndex < trip.days.length && !guardedEveningPlan && chosen
                    ? {
                        nightIndex: chosen.nightIndex,
                        name: chosen.name,
                        placeId: chosen.placeId,
                        previewTarget: { kind: "GOOGLE_PLACE", name: chosen.name, placeId: chosen.placeId },
                      }
                    : null,
                  eveningPlan: guardedEveningPlan,
                  overnightStayArea: day1ArrivalGuard.hideCheckin ? null : canonicalOvernightArea,
                  estimatedCheckinTravelMinutes: day1ArrivalGuard.hideCheckin ? null : estimatedCheckinTravelMinutes,
                  checkinRouteSummary: day1ArrivalGuard.hideCheckin ? null : checkinRouteSummary,
                  freeTimeSuggestions: freeTimeSuggestions.length > 0 ? freeTimeSuggestions : undefined,
                  ...(day1ArrivalGuard.emptyMessage ? { emptyMessage: day1ArrivalGuard.emptyMessage } : {}),
                };

                return (
                  <Fragment key={day.id}>
                    {day.dayIndex === 1 && accessLeg && (
                      <div className={isDimmed ? "dt-day--dimmed my-trips-day-dimmed" : undefined}>
                        <TripsageAccessLegCard
                          leg={accessLeg}
                          only="outbound"
                          departDate={trip.startDate}
                          returnDate={trip.endDate}
                          day1IsTravelOnly={trip.days[0]?.visits.length === 0}
                          inlineHeadingLevel={3}
                          onSelectOption={handleSelectSavedTripTransport}
                        />
                      </div>
                    )}
                    <DayTimeline
                      day={timelineDay}
                      variant="full"
                      dimmed={isDimmed}
                      selectedDestinationId={selectedDestinationId}
                      onSelectDestination={handleSelectDestination}
                      onPreview={(target, trigger) => setPreview({ target, trigger })}
                    />
                    {day.dayIndex === trip.days.length && accessLeg && (
                      <div className={isDimmed ? "dt-day--dimmed my-trips-day-dimmed" : undefined}>
                        <TripsageAccessLegCard
                          leg={accessLeg}
                          only="return"
                          departDate={trip.startDate}
                          returnDate={trip.endDate}
                          inlineHeadingLevel={3}
                          onSelectOption={handleSelectSavedTripTransport}
                        />
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
            <TripPlanningNotes days={plannerDays} />
            <TravelSafetyNote />
            <TripWeatherFootnote />
            </TripWeatherProvider>
          </section>
        </div>

        {/* Right Column: Sticky Interactive Map */}
        <div className="my-trips-map-column">
          <div className="my-trips-map-sticky">
            {plannerDays.some((d) => d.stops.length > 0) ? (
              <ItineraryMap
                day={activePlannerDay}
                days={plannerDays}
                selectedDestinationId={selectedDestinationId}
                focusSelection={focusSelection}
                onSelect={handleSelectDestination}
                overviewOnly={activeDayIndex === null}
                journeyPlan={trip.journey?.plan}
                origin={trip.journey?.journey.origin}
              />
            ) : (
              <div className="my-trips-map-empty">
                <Mountain size={36} aria-hidden="true" />
                <p>Chưa có điểm dừng để hiển thị trên bản đồ.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer / Notes */}
      <footer className="my-trips-detail-footer">
        <p className="my-trips-status-note">
          {trip.manuallyCompletedAt
            ? "Bạn đã đánh dấu chuyến đi hoàn thành thủ công; thao tác này không xác nhận các điểm dừng đã được tham quan."
            : "Trạng thái được tính theo ngày lịch; không xác nhận các điểm dừng đã được tham quan."}
        </p>
      </footer>

      {/* Mobile sticky bottom bar (design §4.2): secondary "Bản đồ" + primary CTA */}
      <div className="my-trips-mobile-bottombar" role="region" aria-label="Thao tác nhanh trên di động">
        <button
          type="button"
          className={travelerButtonClassName({ variant: "secondary", size: "lg", className: "my-trips-mobile-map-btn" })}
          onClick={() => setMobileMapSheetOpen(true)}
        >
          <Map size={16} aria-hidden="true" />
          <span>Bản đồ</span>
        </button>
        {trip.role === "MEMBER" ? (
          trip.publicationId && (
            <Link
              className={travelerButtonClassName({
                variant: "primary",
                size: "lg",
                className: "my-trips-mobile-primary",
              })}
              href={`/trip-companions/${trip.publicationId}/group` as Route}
            >
              <Users size={16} aria-hidden="true" />
              <span>Vào nhóm đồng hành</span>
            </Link>
          )
        ) : (
          trip.status !== "COMPLETED" && (
            <Link
              className={travelerButtonClassName({
                variant: "primary",
                size: "lg",
                className: "my-trips-mobile-primary",
              })}
              href={`/trips/${trip.id}/in-trip` as Route}
              aria-label="Hỏi trợ lý · Trợ lý trong chuyến đi"
            >
              <Sparkles size={16} aria-hidden="true" />
              <span>Hỏi trợ lý</span>
            </Link>
          )
        )}
      </div>

      {/* Mobile map sheet filtered to active day (design §3.9 & §4.2) */}
      {mobileMapSheetOpen && (
        <div
          className="my-trips-map-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Bản đồ hành trình"
          onClick={() => setMobileMapSheetOpen(false)}
        >
          <div className="my-trips-map-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="my-trips-map-sheet-handle" aria-hidden="true" />
            <div className="my-trips-map-sheet-head">
              <strong>
                {activeDayIndex !== null ? `Bản đồ · Ngày ${activeDayIndex}` : "Bản đồ toàn chuyến"}
              </strong>
              <button
                type="button"
                className={travelerButtonClassName({ variant: "icon", size: "sm" })}
                aria-label="Đóng bản đồ"
                onClick={() => setMobileMapSheetOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="my-trips-map-sheet-body">
              {plannerDays.some((d) => d.stops.length > 0) ? (
                <ItineraryMap
                  day={activePlannerDay}
                  days={plannerDays}
                  selectedDestinationId={selectedDestinationId}
                  focusSelection={focusSelection}
                  onSelect={(id) => {
                    setMobileMapSheetOpen(false);
                    handleSelectDestination(id);
                  }}
                  overviewOnly={activeDayIndex === null}
                  journeyPlan={trip.journey?.plan}
                  origin={trip.journey?.journey.origin}
                />
              ) : (
                <div className="my-trips-map-empty">
                  <Mountain size={36} aria-hidden="true" />
                  <p>Chưa có điểm dừng để hiển thị trên bản đồ.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <TripJourneyEditModal
        isOpen={journeyEditModalOpen}
        onClose={() => setJourneyEditModalOpen(false)}
        tripId={trip.id}
        baseRevision={trip.baseRevision}
        initialJourney={trip.journey?.journey}
        returnOnly={trip.days.at(-1)?.visits.length === 0}
        isLegacyOptIn={isLegacyOptInMode}
        onSaved={() => {
          router.refresh();
        }}
      />
      <PlacePreviewModal
        target={preview?.target ?? null}
        returnFocusTo={preview?.trigger ?? null}
        onClose={() => setPreview(null)}
      />
    </main>
  );
}
