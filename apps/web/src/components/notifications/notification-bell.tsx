"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { Bell } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import type { NotificationListResponse, UserNotificationItem } from "@/modules/notifications/notification-contract";
import "./notification-bell.css";

const POLL_INTERVAL_MS = 25_000;

function formatRelativeTimeVi(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return "Vừa xong";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Hôm qua";
  if (days < 7) return `${days} ngày trước`;
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" }).format(new Date(iso));
}

export function NotificationBell() {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<UserNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isAuthenticated = hydrated && !isPending && Boolean(session?.user?.id);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const fetchNotifications = useCallback(async (opts?: { cursor?: string; silent?: boolean }) => {
    if (!isAuthenticated) return;
    if (opts?.cursor) setLoadingMore(true);
    else if (!opts?.silent) setLoading(true);
    try {
      const url = opts?.cursor
        ? `/api/notifications?limit=20&cursor=${encodeURIComponent(opts.cursor)}`
        : "/api/notifications?limit=20";
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) {
        if (!opts?.silent) setError("Không tải được thông báo. Thử lại sau.");
        return;
      }
      const json = (await response.json()) as { success: boolean; data?: NotificationListResponse };
      if (!json.success || !json.data) {
        if (!opts?.silent) setError("Không tải được thông báo. Thử lại sau.");
        return;
      }
      setError(null);
      setUnreadCount(json.data.unreadCount);
      setNextCursor(json.data.nextCursor);
      if (opts?.cursor) {
        setItems((prev) => {
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...json.data!.items.filter((i) => !seen.has(i.id))];
        });
      } else {
        setItems(json.data.items);
      }
    } catch {
      if (!opts?.silent) setError("Mất kết nối khi tải thông báo.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [isAuthenticated]);

  // Initial fetch & tab-visible polling (paused when hidden).
  useEffect(() => {
    if (!isAuthenticated) {
      setItems([]);
      setUnreadCount(0);
      setNextCursor(null);
      setOpen(false);
      return;
    }

    void fetchNotifications({ silent: true });

    let timer: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchNotifications({ silent: true });
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchNotifications({ silent: true });
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isAuthenticated, fetchNotifications]);

  // Close on Escape and outside clicks.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  if (!isAuthenticated) {
    return null;
  }

  const badgeLabel = unreadCount > 9 ? "9+" : unreadCount > 0 ? String(unreadCount) : null;

  async function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      void fetchNotifications({ silent: items.length > 0 });
    }
  }

  async function handleItemClick(item: UserNotificationItem) {
    setOpen(false);
    if (!item.readAt) {
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, readAt: nowIso } : it)));
      setUnreadCount((c) => Math.max(0, c - 1));
      void fetch(`/api/notifications/${encodeURIComponent(item.id)}/read`, {
        method: "POST",
        credentials: "same-origin",
      }).catch(() => {});
    }
    router.push((item.href.startsWith("/") ? item.href : "/") as Route);
  }

  async function handleMarkAllRead() {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      const res = await fetch("/api/notifications/read-all", {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.ok) {
        const nowIso = new Date().toISOString();
        setItems((prev) => prev.map((it) => (it.readAt ? it : { ...it, readAt: nowIso })));
        setUnreadCount(0);
      }
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div className="notif-bell-root" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="notif-bell-trigger"
        aria-label={unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : "Thông báo"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => void handleToggle()}
      >
        <Bell size={18} strokeWidth={1.7} aria-hidden="true" />
        {badgeLabel && <span className="notif-bell-badge" aria-hidden="true">{badgeLabel}</span>}
      </button>

      {open && (
        <section
          className="notif-dropdown"
          role="dialog"
          aria-label="Trung tâm thông báo"
        >
          <div className="notif-dropdown-header">
            <div className="notif-dropdown-title">
              Thông báo
              {unreadCount > 0 && <span className="notif-dropdown-count">({unreadCount} chưa đọc)</span>}
            </div>
            <button
              type="button"
              className="notif-mark-all-btn"
              disabled={unreadCount === 0 || markingAll}
              onClick={() => void handleMarkAllRead()}
            >
              Đánh dấu tất cả
            </button>
          </div>

          <div className="notif-dropdown-list">
            {loading && items.length === 0 ? (
              <div className="notif-empty">Đang tải thông báo…</div>
            ) : error && items.length === 0 ? (
              <div className="notif-error" role="alert">{error}</div>
            ) : items.length === 0 ? (
              <div className="notif-empty">
                Chưa có thông báo mới. Mọi thay đổi về chuyến đi, nhóm đồng hành và cảnh báo đường đèo sẽ hiện tại đây.
              </div>
            ) : (
              items.map((item) => {
                const isRead = Boolean(item.readAt);
                const isHigh = item.priority === "HIGH";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`notif-item-btn ${isHigh ? "is-high" : ""} ${isRead ? "is-read" : ""}`}
                    onClick={() => void handleItemClick(item)}
                  >
                    <span
                      className={`notif-dot ${isHigh ? "is-high" : ""} ${isRead ? "is-read" : ""}`}
                      aria-hidden="true"
                    />
                    <span className="notif-item-content">
                      <span className="notif-item-title">{item.title}</span>
                      <span className="notif-item-body">{item.body}</span>
                      <span className="notif-item-time">{formatRelativeTimeVi(item.createdAt)}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {nextCursor && (
            <div className="notif-dropdown-footer">
              <button
                type="button"
                className="notif-load-more-btn"
                disabled={loadingMore}
                onClick={() => void fetchNotifications({ cursor: nextCursor })}
              >
                {loadingMore ? "Đang tải thêm…" : "Xem thêm thông báo"}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
