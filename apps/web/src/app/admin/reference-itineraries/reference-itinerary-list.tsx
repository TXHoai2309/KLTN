"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { Plus, List, Pencil, Eye, EyeOff, Route as RouteIcon, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { createIdempotencyKey, sendIdempotentMutation } from "@/lib/mutation-client";
import { PACE_LABEL, THEME_LABEL, TRANSPORT_LABEL, type ReferenceItinerarySummaryDto } from "@/modules/reference-itinerary/reference-itinerary-contract";
import { SectionHeading } from "../destinations/destination-ui";

const updatedAt = (value: string) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(value));

function defaultSampleStartDate(): string {
  const next = new Date(Date.now() + 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(next);
}

export default function ReferenceItineraryList({ items: initialItems }: { items: ReferenceItinerarySummaryDto[] }) {
  const [items, setItems] = useState<ReferenceItinerarySummaryDto[]>(initialItems);
  const [statusFilter, setStatusFilter] = useState<"all" | "VISIBLE" | "HIDDEN">("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("vi-VN");
    return items.filter(item => {
      if (statusFilter !== "all" && item.visibility !== statusFilter) return false;
      if (q && !item.title.toLocaleLowerCase("vi-VN").includes(q)) return false;
      return true;
    });
  }, [items, statusFilter, search]);

  const visibleCount = items.filter(i => i.visibility === "VISIBLE").length;
  const hiddenCount = items.length - visibleCount;

  async function toggleVisibility(item: ReferenceItinerarySummaryDto) {
    if (pendingId) return;
    const hiding = item.visibility === "VISIBLE";
    setPendingId(item.id);
    try {
      const url = hiding
        ? `/api/admin/reference-itineraries/${encodeURIComponent(item.id)}/hide`
        : `/api/admin/reference-itineraries/${encodeURIComponent(item.id)}/publish`;
      const payload = hiding
        ? {}
        : { sampleStartDate: defaultSampleStartDate(), transport: item.transports[0] ?? "MOTORCYCLE" };
      const outcome = await sendIdempotentMutation<{ visibility?: "VISIBLE" | "HIDDEN"; updatedAt?: string }>(url, {
        idempotencyKey: createIdempotencyKey(),
        init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
      });
      if (outcome.status === "SUCCESS") {
        const nextVisibility = hiding ? "HIDDEN" : "VISIBLE";
        const nextUpdatedAt = outcome.data?.updatedAt ?? new Date().toISOString();
        setItems(current => current.map(entry => entry.id === item.id ? { ...entry, visibility: nextVisibility, updatedAt: nextUpdatedAt } : entry));
        toast.success(hiding ? `Đã ẩn "${item.title}".` : `Đã bật hiển thị "${item.title}".`, { position: "bottom-right", id: `ri-vis-${item.id}` });
      } else {
        toast.error(outcome.error.message || "Không thể cập nhật trạng thái lịch trình. Hãy mở Chỉnh sửa để kiểm tra.", { position: "bottom-right", id: `ri-vis-${item.id}` });
      }
    } finally {
      setPendingId(null);
    }
  }

  function renderSwitch(item: ReferenceItinerarySummaryDto) {
    const checked = item.visibility === "VISIBLE";
    const busy = pendingId === item.id;
    return (
      <span className="destination-switch-status">
        <button
          type="button"
          role="switch"
          className="destination-visibility-switch"
          aria-checked={checked}
          aria-busy={busy}
          disabled={Boolean(pendingId)}
          aria-label={`${checked ? "Ẩn" : "Hiển thị"} ${item.title}`}
          onClick={() => void toggleVisibility(item)}
        >
          <span className="destination-switch-track" aria-hidden="true">
            <span className="destination-switch-thumb" />
          </span>
        </button>
        {busy ? (
          <LoaderCircle size={15} className="destination-spinner destination-switch-spinner" aria-hidden="true" />
        ) : (
          <span className="destination-switch-label">{checked ? "Đang hiện" : "Đang ẩn"}</span>
        )}
      </span>
    );
  }

  return (
    <main className="destination-page ri-list-page">
      <div className="destination-container">
        <header className="destination-heading">
          <div>
            <h1>Quản lý lịch trình tham khảo</h1>
            <p>Lịch theo chủ đề do nhóm biên soạn. Lịch chỉ hiện cho khách sau khi qua kiểm tra lúc xuất bản.</p>
          </div>
          <Link className="destination-primary" href={"/admin/reference-itineraries/new" as Route}>
            <Plus size={17} aria-hidden="true" />
            Tạo lịch mới
          </Link>
        </header>

        <section className="destination-card destination-list-card" aria-label="Danh sách lịch trình tham khảo">
          <SectionHeading
            icon={List}
            title="Danh sách lịch trình tham khảo"
            description="Thông tin thời lượng, phương tiện, chủ đề và trạng thái xuất bản của các lịch trình tham khảo."
          />

          <nav className="destination-list-views" aria-label="Lọc theo trạng thái hiển thị">
            <button type="button" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
              <List size={15} aria-hidden="true" />Tất cả ({items.length})
            </button>
            <button type="button" aria-pressed={statusFilter === "VISIBLE"} onClick={() => setStatusFilter("VISIBLE")}>
              <Eye size={15} aria-hidden="true" />Đang hiện ({visibleCount})
            </button>
            <button type="button" aria-pressed={statusFilter === "HIDDEN"} onClick={() => setStatusFilter("HIDDEN")}>
              <EyeOff size={15} aria-hidden="true" />Đang ẩn ({hiddenCount})
            </button>
          </nav>

          <form
            className="destination-search"
            role="search"
            onSubmit={event => {
              event.preventDefault();
              setSearch(searchInput.trim());
            }}
          >
            <label htmlFor="ri-admin-search">Tìm theo tiêu đề lịch trình</label>
            <div>
              <input
                id="ri-admin-search"
                type="search"
                maxLength={200}
                value={searchInput}
                onChange={event => setSearchInput(event.target.value)}
                placeholder="Nhập tiêu đề lịch trình..."
              />
              <button type="submit">Tìm kiếm</button>
              {search && (
                <button type="button" onClick={() => { setSearchInput(""); setSearch(""); }}>
                  Xóa tìm kiếm
                </button>
              )}
            </div>
          </form>

          {filtered.length === 0 ? (
            <div className="destination-state destination-empty">
              <span className="destination-empty-icon" aria-hidden="true"><RouteIcon size={30} /></span>
              <h3>{search || statusFilter !== "all" ? "Không tìm thấy lịch trình phù hợp." : "Chưa có lịch trình tham khảo nào."}</h3>
              <p>{search || statusFilter !== "all" ? "Hãy thử từ khóa hoặc bộ lọc trạng thái khác." : "Bắt đầu biên soạn lịch trình tham khảo đầu tiên cho du khách."}</p>
              {!search && statusFilter === "all" && (
                <Link className="destination-primary" href={"/admin/reference-itineraries/new" as Route}>
                  <Plus size={17} aria-hidden="true" />Tạo lịch đầu tiên
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className="destination-table ri-table">
                <table>
                  <caption className="destination-sr-only">Danh sách lịch trình tham khảo quản trị</caption>
                  <thead>
                    <tr>
                      <th scope="col">Tiêu đề</th>
                      <th scope="col">Thời lượng &amp; Phương tiện</th>
                      <th scope="col">Chủ đề</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Cập nhật gần nhất</th>
                      <th scope="col">Hành động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(item => (
                      <tr key={item.id}>
                        <td><span className="destination-row-name">{item.title}</span></td>
                        <td className="ri-cell-meta">
                          <strong>{item.durationDays} ngày · {item.stopCount} điểm</strong>
                          <span>{item.transports.map(t => TRANSPORT_LABEL[t]).join(", ")} · nhịp {PACE_LABEL[item.pace].toLowerCase()}</span>
                        </td>
                        <td>
                          <div className="ri-cell-tags">
                            {item.themes.length > 0 ? item.themes.map(theme => (
                              <span key={theme} className="ri-table-tag">{THEME_LABEL[theme]}</span>
                            )) : "—"}
                          </div>
                        </td>
                        <td>{renderSwitch(item)}</td>
                        <td className="destination-date">{updatedAt(item.updatedAt)}</td>
                        <td>
                          <div className="destination-row-actions">
                            <Link className="destination-edit" href={`/admin/reference-itineraries/${item.id}` as Route} aria-label={`Chỉnh sửa ${item.title}`}>
                              <Pencil size={15} aria-hidden="true" />Chỉnh sửa
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="destination-mobile-list">
                {filtered.map(item => (
                  <article key={item.id} className="destination-mobile-card">
                    <div className="destination-mobile-title">
                      <h3>{item.title}</h3>
                      {renderSwitch(item)}
                    </div>
                    <dl>
                      <div><dt>Lịch trình</dt><dd>{item.durationDays} ngày · {item.stopCount} điểm · {item.transports.map(t => TRANSPORT_LABEL[t]).join(", ")}</dd></div>
                      <div><dt>Chủ đề</dt><dd>{item.themes.map(t => THEME_LABEL[t]).join(", ") || "—"}</dd></div>
                      <div><dt>Cập nhật</dt><dd>{updatedAt(item.updatedAt)}</dd></div>
                    </dl>
                    <div className="destination-row-actions">
                      <Link className="destination-edit" href={`/admin/reference-itineraries/${item.id}` as Route}>
                        <Pencil size={15} aria-hidden="true" />Chỉnh sửa
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}

          <footer className="destination-list-footer">
            <p>Đang hiển thị {filtered.length} / {items.length} lịch trình tham khảo.</p>
          </footer>
        </section>
      </div>
    </main>
  );
}
