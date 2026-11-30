import Link from "next/link";
import type { Route } from "next";
import { headers } from "next/headers";
import AccessDenied from "@/components/access-denied";
import { culturePageAccess } from "../culture/page-access";
import { listReferenceItineraries } from "@/modules/reference-itinerary/reference-itinerary-service";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { PACE_LABEL, THEME_LABEL, TRANSPORT_LABEL } from "@/modules/reference-itinerary/reference-itinerary-contract";
import "@/components/admin/admin-form-shell.css";
import "./reference-admin.css";

export const dynamic = "force-dynamic";
const updated = (value: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(value));

export default async function Page() {
  if (!await culturePageAccess("/admin/reference-itineraries")) return <AccessDenied />;
  const { items } = await listReferenceItineraries(await headers(), deps);
  return (
    <main className="af-root ri-admin">
      <header className="ri-admin-head">
        <div>
          <h1>Lịch trình tham khảo</h1>
          <p>Lịch theo chủ đề do nhóm biên soạn. Lịch chỉ hiện cho khách sau khi qua kiểm tra lúc xuất bản.</p>
        </div>
        <Link className="af-btn af-btn-primary" href={"/admin/reference-itineraries/new" as Route}>Tạo lịch mới</Link>
      </header>
      {items.length === 0 ? <p className="ri-empty">Chưa có lịch nào.</p> : (
        <ul className="ri-admin-list">
          {items.map(item => (
            <li key={item.id}>
              <Link href={`/admin/reference-itineraries/${item.id}` as Route} className="ri-admin-card">
                <span className={`ri-badge ri-badge--${item.visibility === "VISIBLE" ? "on" : "off"}`}>{item.visibility === "VISIBLE" ? "Đang hiện" : "Đang ẩn"}</span>
                <strong>{item.title}</strong>
                <span className="ri-meta">{item.durationDays} ngày · {item.transports.map(t => TRANSPORT_LABEL[t]).join(", ")} · nhịp {PACE_LABEL[item.pace].toLowerCase()} · {item.stopCount} điểm</span>
                <span className="ri-tags">{item.themes.map(theme => <span key={theme} className="ri-tag">{THEME_LABEL[theme]}</span>)}</span>
                <span className="ri-meta">Cập nhật {updated(item.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
