"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Plus, List, Pencil, ChevronLeft, ChevronRight, AlertTriangle, Mountain, Archive, Trash2, RotateCcw } from "lucide-react";
import { loadCultureList, deleteCultureItem, restoreCultureItem, CultureReadError } from "@/lib/culture-client";
import { authorizationFeedback } from "@/lib/authorization-feedback";
import { createIdempotencyKey } from "@/lib/mutation-client";
import type { CultureList as ListDto } from "@/modules/culture/culture-contract";
import { takeCultureSaved } from "@/lib/culture-save-notice";
import { SectionHeading, LoadingState } from "../destinations/destination-ui";

import CulturePageHeader from "./culture-page-header";
import { useCultureVisibility } from "./culture-visibility-action";

const updatedAt = (value: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
type CultureListItem = ListDto["items"][number];

export default function CultureList() {
  useEffect(() => { const notice = takeCultureSaved(); if (notice) toast.success(notice, { position: "bottom-right", id: "culture-saved", duration: 5000 }); }, []);
  const [data, setData] = useState<ListDto | null>(null);
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"active" | "deleted">("active");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<CultureListItem | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const visibilityAction = useCultureVisibility(dto => setData(current => current ? { ...current, items: current.items.map(item => item.id === dto.id ? { ...item, visibility: dto.visibility, updatedAt: dto.updatedAt } : item) } : current));
  const busy = visibilityAction.busy || lifecycleBusy;

  useEffect(() => {
    let active = true; setData(null); setError("");
    void loadCultureList(page, undefined, view).then(value => { if (active) setData(value); }).catch(error => {
      if (active) {
        const message = error instanceof CultureReadError ? authorizationFeedback(error.status) ?? error.message : "Không thể tải danh sách. Vui lòng thử lại.";
        setError(message); toast.error(message, { position: "bottom-right", id: "culture-load" });
      }
    });
    return () => { active = false; };
  }, [page, reload, view]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (confirmDelete && !dialog.open) dialog.showModal();
    if (!confirmDelete && dialog.open) dialog.close();
  }, [confirmDelete]);

  function removeItemFromList(id: string) {
    setData(current => current ? { ...current, items: current.items.filter(item => item.id !== id) } : current);
    if (data?.items.length === 1 && page > 1) setPage(value => value - 1);
    else setReload(value => value + 1);
  }

  async function executeDelete(item: CultureListItem) {
    if (busy) return;
    setLifecycleBusy(true);
    try {
      const outcome = await deleteCultureItem(item.id, createIdempotencyKey());
      if (outcome.status === "SUCCESS") {
        setConfirmDelete(null);
        toast.success(`Đã xóa "${item.title}". Có thể khôi phục trong mục Đã xóa.`, { position: "bottom-right", id: `culture-delete-${item.id}` });
        removeItemFromList(item.id);
      } else {
        toast.error(outcome.error.message, { position: "bottom-right", id: `culture-delete-${item.id}` });
      }
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function executeRestore(item: CultureListItem) {
    if (busy) return;
    setLifecycleBusy(true);
    try {
      const outcome = await restoreCultureItem(item.id, createIdempotencyKey());
      if (outcome.status === "SUCCESS") {
        toast.success(`Đã khôi phục "${item.title}" về trạng thái Đang ẩn.`, { position: "bottom-right", id: `culture-restore-${item.id}` });
        removeItemFromList(item.id);
      } else {
        toast.error(outcome.error.message, { position: "bottom-right", id: `culture-restore-${item.id}` });
      }
    } finally {
      setLifecycleBusy(false);
    }
  }

  return <main className="destination-page culture-page"><div className="destination-container">
    <CulturePageHeader mode="list" />
    {visibilityAction.feedback}
    <section className="destination-card destination-list-card" aria-label={view === "active" ? "Danh sách nội dung văn hóa" : "Danh sách nội dung văn hóa đã xóa"}>
      <SectionHeading icon={view === "active" ? List : Archive} title={view === "active" ? "Danh sách nội dung văn hóa" : "Nội dung văn hóa đã xóa"} description={view === "active" ? "Thông tin và trạng thái hiện tại của các nội dung văn hóa." : "Các bài viết văn hóa đã xóa mềm. Khôi phục sẽ đưa bài về trạng thái Đang ẩn."} />
      <nav className="destination-list-views" aria-label="Lọc danh sách nội dung văn hóa">
        <button type="button" aria-pressed={view === "active"} disabled={busy} onClick={() => { setPage(1); setView("active"); }}><List size={15} aria-hidden="true" />Đang quản lý</button>
        <button type="button" aria-pressed={view === "deleted"} disabled={busy} onClick={() => { setPage(1); setView("deleted"); }}><Archive size={15} aria-hidden="true" />Đã xóa</button>
      </nav>
      {error ? <div className="destination-state" role="alert"><AlertTriangle size={28} aria-hidden="true" /><h3>Chưa tải được danh sách</h3><p>{error}</p><button type="button" onClick={() => setReload(value => value + 1)}>Thử lại</button></div> : !data ? <LoadingState>Đang tải danh sách…</LoadingState> : data.items.length === 0 ? <div className="destination-state destination-empty"><span className="destination-empty-icon" aria-hidden="true">{view === "active" ? <Mountain size={32} /> : <Archive size={30} />}</span><h3>{view === "active" ? "Chưa có nội dung văn hóa nào." : "Không có nội dung văn hóa đã xóa."}</h3><p>{view === "active" ? "Bắt đầu với nội dung và nguồn của nội dung văn hóa đầu tiên." : "Nội dung văn hóa được xóa mềm sẽ xuất hiện tại đây để Admin khôi phục."}</p>{view === "active" && <Link className="destination-primary" href="/admin/culture/new"><Plus size={17} aria-hidden="true" />Tạo nội dung văn hóa đầu tiên</Link>}</div> : <>
        <div className="destination-table"><table><caption className="destination-sr-only">{view === "active" ? "Danh sách nội dung văn hóa quản trị" : "Danh sách nội dung văn hóa đã xóa"}</caption><thead><tr>{["Tiêu đề", "Điểm đến liên quan", "Nguồn", view === "active" ? "Trạng thái" : "Trạng thái trước xóa", view === "active" ? "Cập nhật gần nhất" : "Ngày xóa", "Hành động"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(item => <tr key={item.id}><td><span className="destination-row-name">{item.title}</span></td><td>{item.destinations.map(d => d.name).join(", ") || "—"}</td><td>{item.sourceTitle || item.sourceUrl || "—"}</td><td>{view === "active" ? visibilityAction.action(item) : <span className={`destination-badge ${item.visibility === "VISIBLE" ? "is-visible" : "is-hidden"}`}>{item.visibility === "VISIBLE" ? "Đang hiển thị" : "Đang ẩn"}</span>}</td><td className="destination-date">{updatedAt(view === "deleted" && item.deletedAt ? item.deletedAt : item.updatedAt)}</td><td><div className="destination-row-actions">{view === "active" ? <><Link className="destination-edit" href={`/admin/culture/${item.id}/edit`} aria-label={`Chỉnh sửa ${item.title}`}><Pencil size={15} aria-hidden="true" />Chỉnh sửa</Link><button type="button" className="destination-delete" disabled={busy} onClick={() => setConfirmDelete(item)} aria-label={`Xóa ${item.title}`}><Trash2 size={15} aria-hidden="true" />Xóa</button></> : <button type="button" className="destination-restore" disabled={busy} onClick={() => void executeRestore(item)} aria-label={`Khôi phục ${item.title}`}><RotateCcw size={15} aria-hidden="true" />Khôi phục</button>}</div></td></tr>)}</tbody></table></div>
        <div className="destination-mobile-list">{data.items.map(item => <article key={item.id} className="destination-mobile-card"><div className="destination-mobile-title"><h3>{item.title}</h3>{view === "active" ? visibilityAction.action(item) : <span className={`destination-badge ${item.visibility === "VISIBLE" ? "is-visible" : "is-hidden"}`}>{item.visibility === "VISIBLE" ? "Đang hiển thị" : "Đang ẩn"}</span>}</div><dl><div><dt>Điểm đến</dt><dd>{item.destinations.map(d => d.name).join(", ") || "—"}</dd></div><div><dt>Nguồn</dt><dd>{item.sourceTitle || item.sourceUrl || "—"}</dd></div><div><dt>{view === "active" ? "Cập nhật" : "Ngày xóa"}</dt><dd>{updatedAt(view === "deleted" && item.deletedAt ? item.deletedAt : item.updatedAt)}</dd></div></dl><div className="destination-row-actions">{view === "active" ? <><Link className="destination-edit" href={`/admin/culture/${item.id}/edit`} aria-label={`Chỉnh sửa ${item.title}`}><Pencil size={15} aria-hidden="true" />Chỉnh sửa</Link><button type="button" className="destination-delete" disabled={busy} onClick={() => setConfirmDelete(item)} aria-label={`Xóa ${item.title}`}><Trash2 size={15} aria-hidden="true" />Xóa</button></> : <button type="button" className="destination-restore" disabled={busy} onClick={() => void executeRestore(item)} aria-label={`Khôi phục ${item.title}`}><RotateCcw size={15} aria-hidden="true" />Khôi phục</button>}</div></article>)}</div>
      </>}
      {data && <footer className="destination-list-footer"><p>{data.items.length ? `Đang hiển thị ${data.items.length} ${view === "active" ? "nội dung văn hóa" : "nội dung văn hóa đã xóa"} trên trang này.` : view === "active" ? "Dữ liệu nội dung văn hóa sẽ xuất hiện tại đây." : "Danh sách đã xóa hiện đang trống."}</p><nav className="destination-pagination" aria-label="Phân trang"><button type="button" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} aria-hidden="true" /><span>Trang trước</span></button><span className="destination-current-page" aria-current="page">Trang {page}</span><button type="button" disabled={busy || !data.hasMore} onClick={() => setPage(value => value + 1)}><span>Trang sau</span><ChevronRight size={16} aria-hidden="true" /></button></nav></footer>}
    </section>
    <dialog ref={dialogRef} className="destination-confirm" onCancel={event => { event.preventDefault(); if (!busy) setConfirmDelete(null); }}>
      <h3>Xóa nội dung văn hóa?</h3>
      <p><strong>{confirmDelete?.title}</strong> sẽ bị ẩn khỏi trang Khám phá, Yêu thích và truy xuất AI. Bạn có thể khôi phục lại bất cứ lúc nào trong mục <strong>Đã xóa</strong>.</p>
      <div>
        <button type="button" disabled={busy} onClick={() => setConfirmDelete(null)}>Hủy</button>
        <button type="button" className="destination-destructive" disabled={busy} onClick={() => { if (confirmDelete) void executeDelete(confirmDelete); }}>Xác nhận xóa</button>
      </div>
    </dialog>
  </div></main>;
}
