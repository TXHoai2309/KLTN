"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLogo } from "./brand-logo";
import type { Route } from "next";
import {
  Menu,
  X,
  Home,
  Compass,
  AlertTriangle,
  Sparkles,
  Heart,
  CalendarDays,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ModeToggle } from "./mode-toggle";
import UserMenu from "./user-menu";
import { NotificationBell } from "./notifications/notification-bell";
import { ProtectedLink } from "./protected-link";
import type { AuthIntent } from "@/lib/auth-intent-config";
import "./header.css";

export default function Header() {
  const pathname = usePathname();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeAlertCount, setActiveAlertCount] = useState<number>(0);
  const toggleBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Live active road-safety alerts badge on the "Cảnh báo" nav item (public count, gentle polling + instant event sync).
  useEffect(() => {
    let active = true;
    const loadAlertCount = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/safety-alerts?status=ACTIVE&limit=1", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { success?: boolean; data?: { totalActive?: number } };
        if (active && json.success && typeof json.data?.totalActive === "number") {
          setActiveAlertCount(json.data.totalActive);
        }
      } catch {
        // Keep last known count quietly.
      }
    };
    const onCountEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<number>).detail;
      if (typeof detail === "number" && Number.isFinite(detail) && detail >= 0) {
        setActiveAlertCount(detail);
      }
    };
    void loadAlertCount();
    const timer = window.setInterval(() => {
      void loadAlertCount();
    }, 45_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void loadAlertCount();
    };
    window.addEventListener("kltn:safety-alerts-count", onCountEvent);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("kltn:safety-alerts-count", onCountEvent);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Detect scroll to toggle transparent crystal top vs elevated opaque frosted glass
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 15);
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Track scroll progress exclusively on landing page
  useEffect(() => {
    if (pathname !== "/") {
      setScrollProgress(0);
      return;
    }

    let ticking = false;

    const handleProgress = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const docEl = document.documentElement;
          const totalHeight = docEl.scrollHeight - window.innerHeight;
          const currentScroll = window.scrollY || docEl.scrollTop || 0;
          const progress = totalHeight > 0 ? Math.min(1, Math.max(0, currentScroll / totalHeight)) : 0;
          setScrollProgress(progress);
          ticking = false;
        });
        ticking = true;
      }
    };

    handleProgress();
    window.addEventListener("scroll", handleProgress, { passive: true });
    window.addEventListener("resize", handleProgress, { passive: true });

    return () => {
      window.removeEventListener("scroll", handleProgress);
      window.removeEventListener("resize", handleProgress);
    };
  }, [pathname]);

  // Close mobile drawer on route change
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  // Keep the modal drawer's keyboard focus inside it and restore the page on close.
  useEffect(() => {
    if (!isMobileMenuOpen || !drawerRef.current) return;

    const drawer = drawerRef.current;
    const originalOverflow = document.body.style.overflow;
    const background = Array.from(document.body.children)
      .filter((element): element is HTMLElement =>
        element instanceof HTMLElement && element !== drawer && !element.classList.contains("site-mobile-overlay")
      )
      .map((element) => ({ element, wasInert: element.inert }));

    background.forEach(({ element }) => { element.inert = true; });
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setIsMobileMenuOpen(false);
        window.setTimeout(() => toggleBtnRef.current?.focus(), 0);
        return;
      }
      if (event.key !== "Tab" || document.querySelector('[role="menu"]')) return;

      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      background.forEach(({ element, wasInert }) => { element.inert = wasInert; });
      document.body.style.overflow = originalOverflow;
    };
  }, [isMobileMenuOpen]);

  if (pathname === "/login") {
    return (
      <header className="auth-header">
        <Link className="auth-brand" href="/" aria-label="Hà Giang Travel Assistant - Trang chủ">
          <span className="auth-brand-mark" aria-hidden="true">
            <BrandLogo size={36} />
          </span>
          <span className="auth-brand-copy">
            <strong>Hà Giang</strong>
            <span>Travel Assistant</span>
          </span>
        </Link>
        <nav className="auth-header-nav" aria-label="Điều hướng chính">
          <Link href="/">Trang chủ</Link>
        </nav>
        <ModeToggle className="auth-theme-toggle" locale="vi" />
      </header>
    );
  }

  interface HeaderNavLink {
    to: string;
    label: string;
    icon: typeof Home;
    isAi?: boolean;
    protected?: boolean;
    intent?: AuthIntent;
  }

  const links: HeaderNavLink[] = [
    { to: "/", label: "Trang chủ", icon: Home },
    { to: "/explore", label: "Khám phá", icon: Compass },
    { to: "/safety-alerts", label: "Cảnh báo", icon: AlertTriangle },
    // Owner decision 2026-12-01: culture lives inside Khám phá ("Nội dung văn hóa"), not as its own menu item.
    { to: "/assistant", label: "Trợ lý AI", icon: Sparkles, isAi: true },
    { to: "/trips", label: "Chuyến đi của tôi", icon: CalendarDays, protected: true, intent: "trips" },
    { to: "/favorites", label: "Yêu thích", icon: Heart, protected: true, intent: "favorites" },
  ];

  const isLinkActive = (to: string) => {
    if (to === "/") return pathname === "/";
    if (to === "/explore") return pathname === "/explore" || pathname.startsWith("/destinations/");
    return pathname === to || pathname.startsWith(`${to}/`);
  };

  return (
    <header className={`site-header ${isScrolled ? "is-scrolled" : "is-top"}`}>
      <div className="site-header-inner">
        {/* Left: Branding */}
        <Link className="site-brand" href="/" aria-label="Hà Giang Travel Assistant - Trang chủ">
          <span className="site-brand-mark" aria-hidden="true">
            <BrandLogo size={38} />
          </span>
          <span className="site-brand-copy">
            <strong>Hà Giang</strong>
            <span className="site-brand-sub">travel assistant</span>
          </span>
        </Link>

        {/* Center: Desktop Navigation */}
        <nav className="site-nav" aria-label="Điều hướng chính">
          {links.map(({ to, label, isAi, protected: isProtected, intent }) => {
            const active = isLinkActive(to);
            const content = (
              <>
                <span>{label}</span>
                {isAi && <span className="site-nav-ai-pill">AI</span>}
                {to === "/safety-alerts" && activeAlertCount > 0 && (
                  <span
                    className="site-nav-alert-pill"
                    aria-label={`${activeAlertCount} cảnh báo đường đèo đang hoạt động`}
                  >
                    {activeAlertCount > 99 ? "99+" : activeAlertCount}
                  </span>
                )}
              </>
            );

            if (isProtected) {
              return (
                <ProtectedLink
                  key={to}
                  href={to}
                  intent={intent}
                  className={`site-nav-link ${isAi ? "site-nav-link-ai" : ""}`}
                  data-active={active || undefined}
                  aria-current={active ? "page" : undefined}
                >
                  {content}
                </ProtectedLink>
              );
            }

            return (
              <Link
                key={to}
                href={to as Route}
                className={`site-nav-link ${isAi ? "site-nav-link-ai" : ""}`}
                data-active={active || undefined}
                aria-current={active ? "page" : undefined}
              >
                {content}
              </Link>
            );
          })}
        </nav>

        {/* Right: Controls & Actions */}
        <div className="site-header-actions">
          <NotificationBell />
          <ModeToggle className="site-theme-toggle" locale="vi" />
          <UserMenu />
          <button
            ref={toggleBtnRef}
            type="button"
            className="site-mobile-toggle"
            aria-expanded={isMobileMenuOpen}
            aria-controls="site-mobile-drawer"
            aria-label={isMobileMenuOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
            onClick={() => setIsMobileMenuOpen((prev) => !prev)}
          >
            {isMobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer & Backdrop (teleported to body to escape header containing block) */}
      {mounted &&
        createPortal(
          <>
            <div
              className={`site-mobile-overlay ${isMobileMenuOpen ? "site-mobile-overlay-open" : ""}`}
              aria-hidden={!isMobileMenuOpen}
              onClick={() => {
                setIsMobileMenuOpen(false);
                window.setTimeout(() => toggleBtnRef.current?.focus(), 0);
              }}
            />

            <aside
              ref={drawerRef}
              id="site-mobile-drawer"
              className={`site-mobile-drawer ${isMobileMenuOpen ? "site-mobile-drawer-open" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-label="Menu điều hướng di động"
              aria-hidden={!isMobileMenuOpen}
            >
              <div className="site-mobile-drawer-header">
                <Link
                  className="site-brand"
                  href="/"
                  aria-label="Hà Giang Travel Assistant - Trang chủ"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <span className="site-brand-mark" aria-hidden="true">
                    <BrandLogo size={34} />
                  </span>
                  <span className="site-brand-copy">
                    <strong>Hà Giang</strong>
                    <span>Travel Assistant</span>
                  </span>
                </Link>
                <button
                  key={isMobileMenuOpen ? "open" : "closed"}
                  autoFocus={isMobileMenuOpen}
                  type="button"
                  className="site-mobile-drawer-close"
                  aria-label="Đóng menu"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    window.setTimeout(() => toggleBtnRef.current?.focus(), 0);
                  }}
                >
                  <X className="size-5" />
                </button>
              </div>

              <nav className="site-mobile-nav" aria-label="Điều hướng di động">
                {links.map(({ to, label, icon: Icon, isAi, protected: isProtected, intent }) => {
                  const active = isLinkActive(to);
                  const content = (
                    <>
                      <span className="site-mobile-nav-icon">
                        <Icon className="size-4" />
                      </span>
                      <span className="site-mobile-nav-label">{label}</span>
                      {isAi && <span className="site-mobile-ai-badge">AI</span>}
                      {to === "/safety-alerts" && activeAlertCount > 0 && (
                        <span className="site-mobile-alert-badge">
                          {activeAlertCount > 99 ? "99+" : activeAlertCount}
                        </span>
                      )}
                    </>
                  );

                  if (isProtected) {
                    return (
                      <ProtectedLink
                        key={to}
                        href={to}
                        intent={intent}
                        className="site-mobile-nav-link"
                        data-active={active || undefined}
                        aria-current={active ? "page" : undefined}
                        onGuestIntercept={() => {
                          setIsMobileMenuOpen(false);
                        }}
                        onClick={() => setIsMobileMenuOpen(false)}
                      >
                        {content}
                      </ProtectedLink>
                    );
                  }

                  return (
                    <Link
                      key={to}
                      href={to as Route}
                      className="site-mobile-nav-link"
                      data-active={active || undefined}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setIsMobileMenuOpen(false)}
                    >
                      {content}
                    </Link>
                  );
                })}
              </nav>

              <div className="site-mobile-drawer-footer">
                <div className="site-mobile-drawer-footer-row">
                  <span className="site-mobile-footer-text">Giao diện sáng / tối</span>
                  <ModeToggle className="site-theme-toggle" locale="vi" />
                </div>
              </div>
            </aside>
          </>,
          document.body
        )}
      {pathname === "/" && (
        <div
          className="header-scroll-progress"
          role="progressbar"
          aria-valuenow={Math.round(scrollProgress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Tiến trình cuộn trang"
          style={{ transform: `scaleX(${scrollProgress})` }}
        />
      )}
    </header>
  );
}
