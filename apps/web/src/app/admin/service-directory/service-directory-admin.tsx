"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Bus, Eye, EyeOff, Pencil, Plus } from "lucide-react";
import { fetchAuthWithTimeout } from "@/lib/auth-fetch";
import { authorizationFeedback } from "@/lib/authorization-feedback";
import {
  SERVICE_KIND_LABELS, SERVICE_KINDS, serviceEntryDtoSchema, serviceEntryInputSchema, type ServiceEntryDto, type ServiceEntryInput,
} from "@/modules/service-directory/service-directory-contract";
import { SectionHeading, LoadingState } from "../destinations/destination-ui";

/** Ticket 18 (ADR-61 §3): admin list + form for the service directory. Writes keep the same key until a definite result. */
type Draft = Record<Exclude<keyof ServiceEntryInput, "pickupLatitude" | "pickupLongitude" | "url" | "visibility" | "kind">, string> & { kind: ServiceEntryInput["kind"]; url: string; lat: string; lng: string; visibility: ServiceEntryInput["visibility"] };
const today = () => new Date().toISOString().slice(0, 10);
const emptyDraft = (): Draft => ({ kind: "BUS_OPERATOR", name: "", area: "", url: "", phone: "", schedule: "", vehicleType: "", priceNote: "", pickupPoint: "", lat: "", lng: "", verifiedOn: today(), visibility: "HIDDEN" });
const fromDto = (dto: ServiceEntryDto): Draft => ({
  kind: dto.kind, name: dto.name, area: dto.area, url: dto.url ?? "", phone: dto.phone ?? "", schedule: dto.schedule ?? "", vehicleType: dto.vehicleType ?? "",
  priceNote: dto.priceNote ?? "", pickupPoint: dto.pickupPoint ?? "", lat: dto.pickupLatitude?.toString() ?? "", lng: dto.pickupLongitude?.toString() ?? "", verifiedOn: dto.verifiedOn, visibility: dto.visibility,
});
const toInput = (d: Draft): unknown => ({
  kind: d.kind, name: d.name, area: d.area, url: d.url.trim() || null, phone: d.phone, schedule: d.schedule, vehicleType: d.vehicleType, priceNote: d.priceNote,
  pickupPoint: d.pickupPoint, pickupLatitude: d.lat.trim() ? Number(d.lat) : null, pickupLongitude: d.lng.trim() ? Number(d.lng) : null, verifiedOn: d.verifiedOn, visibility: d.visibility,
});

async function write(url: string, method: string, input: unknown, key: string): Promise<{ status: "SUCCESS"; data: ServiceEntryDto } | { status: "FAILED"; message: string; httpStatus: number } | { status: "UNKNOWN" }> {
  try {
    const response = await fetchAuthWithTimeout(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(input) });
    const body = await response.json();
    if (response.ok && body?.success === true && body.operationStatus === "SUCCESS") {
      const parsed = serviceEntryDtoSchema.safeParse(body.data);
      if (parsed.success) return { status: "SUCCESS", data: parsed.data };
    }
    if (!response.ok && body?.operationStatus === "FAILED") return { status: "FAILED", httpStatus: response.status, message: typeof body.error?.message === "string" ? body.error.message : "Không lưu được dịch vụ." };
    return { status: "UNKNOWN" };
  } catch { return { status: "UNKNOWN" }; }
}

export default function ServiceDirectoryAdmin() {
  const [items, setItems] = useState<ServiceEntryDto[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    void fetchAuthWithTimeout("/api/admin/service-directory", { cache: "no-store", credentials: "same-origin" }).then(async response => {
      const body = await response.json();
      if (!response.ok || body?.success !== true) throw new Error(authorizationFeedback(response.status) ?? "Không tải được danh bạ.");
      setItems((body.data.items as unknown[]).map(item => serviceEntryDtoSchema.parse(item)));
    }).catch(e => setError(e instanceof Error ? e.message : "Không tải được danh bạ."));
  }, []);

  async function save(id: string | null, draft: Draft) {
    const input = toInput(draft);
    const check = serviceEntryInputSchema.safeParse(input);
    if (!check.success) { toast.error(check.error.issues[0]?.message ?? "Thông tin chưa hợp lệ."); return; }
    const signature = JSON.stringify({ id, input });
    // UNKNOWN is retried with the identical payload and key (shared idempotency contract).
    if (!pending.current || pending.current.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    const result = await write(id ? `/api/admin/service-directory/${encodeURIComponent(id)}` : "/api/admin/service-directory", id ? "PATCH" : "POST", input, pending.current.key);
    setBusy(false);
    if (result.status === "UNKNOWN") { toast.warning("Chưa xác định được kết quả lưu. Bấm Lưu lại để thử với cùng nội dung."); return; }
    pending.current = null;
    if (result.status === "FAILED") { toast.error(authorizationFeedback(result.httpStatus) ?? result.message); return; }
    setItems(current => { const rest = (current ?? []).filter(item => item.id !== result.data.id); return [...rest, result.data].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, "vi")); });
    setEditing(null);
    toast.success("Đã lưu dịch vụ.");
  }

  const field = (key: keyof Draft, label: string, props: Record<string, unknown> = {}) => editing && (
    <div className="af-field">
      <label htmlFor={`sd-${key}`} className="af-label">{label}</label>
      <input id={`sd-${key}`} className="af-input" value={editing.draft[key]} disabled={busy} onChange={e => setEditing({ ...editing, draft: { ...editing.draft, [key]: e.target.value } })} {...props} />
    </div>
  );

  return <main className="destination-page"><div className="destination-container">
    <section className="destination-card" aria-label="Danh bạ dịch vụ">
      <SectionHeading icon={Bus} title="Danh bạ dịch vụ" description="Nhà xe, thuê xe, thuyền, limousine do admin kiểm tra. Chỉ mục đang hiển thị mới được gợi ý cho khách; ghi ngày cập nhật mỗi lần kiểm tra lại." />
      <button type="button" className="destination-primary" disabled={busy} onClick={() => setEditing({ id: null, draft: emptyDraft() })}><Plus size={17} aria-hidden="true" />Thêm dịch vụ</button>
      {error ? <p role="alert">{error}</p> : !items ? <LoadingState>Đang tải danh bạ…</LoadingState> : items.length === 0 ? <p>Chưa có dịch vụ nào.</p> : (
        <table className="destination-table">
          <thead><tr><th scope="col">Dịch vụ</th><th scope="col">Loại</th><th scope="col">Khu vực</th><th scope="col">Cập nhật</th><th scope="col">Trạng thái</th><th scope="col"><span className="sr-only">Sửa</span></th></tr></thead>
          <tbody>{items.map(item => (
            <tr key={item.id}>
              <td>{item.name}</td><td>{SERVICE_KIND_LABELS[item.kind]}</td><td>{item.area}</td><td>{item.verifiedOn.split("-").reverse().join("/")}</td>
              <td>{item.visibility === "VISIBLE" ? <><Eye size={14} aria-hidden="true" /> Đang hiển thị</> : <><EyeOff size={14} aria-hidden="true" /> Đang ẩn</>}</td>
              <td><button type="button" disabled={busy} onClick={() => setEditing({ id: item.id, draft: fromDto(item) })}><Pencil size={14} aria-hidden="true" />Sửa</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
    {editing && (
      <form className="destination-card af-form" aria-label={editing.id ? "Sửa dịch vụ" : "Thêm dịch vụ"} onSubmit={e => { e.preventDefault(); void save(editing.id, editing.draft); }}>
        <div className="af-field">
          <label htmlFor="sd-kind" className="af-label">Loại dịch vụ</label>
          <select id="sd-kind" className="af-input" value={editing.draft.kind} disabled={busy} onChange={e => setEditing({ ...editing, draft: { ...editing.draft, kind: e.target.value as Draft["kind"] } })}>
            {SERVICE_KINDS.map(kind => <option key={kind} value={kind}>{SERVICE_KIND_LABELS[kind]}</option>)}
          </select>
        </div>
        {field("name", "Tên dịch vụ", { required: true, maxLength: 200 })}
        {field("area", "Khu vực (ví dụ: Hà Nội, TP Hà Giang)", { required: true, maxLength: 100 })}
        {field("url", "Link (chỉ HTTPS công khai)", { type: "url", maxLength: 2000, placeholder: "https://" })}
        {field("phone", "Số điện thoại", { maxLength: 40, inputMode: "tel" })}
        {field("schedule", "Giờ chạy", { maxLength: 500 })}
        {field("vehicleType", "Loại xe", { maxLength: 200 })}
        {field("priceNote", "Giá tham khảo", { maxLength: 300 })}
        {field("pickupPoint", "Điểm đón", { maxLength: 300 })}
        {field("lat", "Vĩ độ điểm đón", { inputMode: "decimal" })}
        {field("lng", "Kinh độ điểm đón", { inputMode: "decimal" })}
        {field("verifiedOn", "Ngày kiểm tra", { type: "date", required: true })}
        <label className="dv3-check"><input type="checkbox" checked={editing.draft.visibility === "VISIBLE"} disabled={busy} onChange={e => setEditing({ ...editing, draft: { ...editing.draft, visibility: e.target.checked ? "VISIBLE" : "HIDDEN" } })} /><span>Hiển thị cho khách</span></label>
        <div className="af-actions">
          <button type="submit" className="destination-primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button>
          <button type="button" disabled={busy} onClick={() => { pending.current = null; setEditing(null); }}>Hủy</button>
        </div>
      </form>
    )}
  </div></main>;
}
