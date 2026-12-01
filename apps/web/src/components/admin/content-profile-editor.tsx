"use client";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { z } from "zod";
import { Textarea } from "@KLTN/ui/components/textarea";
import {
  createIdempotencyKey,
  sendIdempotentMutation,
} from "@/lib/mutation-client";
import { fetchAuthWithTimeout } from "@/lib/auth-fetch";
import {
  publicHttpsUrl,
  referenceId,
  sourceSchema,
  mediaSchema,
  type DestinationProfile,
  type CultureProfile,
  type ContentSourceInput,
  type ContentMediaInput,
} from "@/modules/content-profile/content-profile-contract";
import {
  BookOpen,
  MapPinned,
  Users,
  Images,
  ShieldCheck,
  Ticket,
  MapPin,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  Upload,
  LoaderCircle,
  Check,
  ChevronDown,
  X,
} from "lucide-react";
import {
  AdminSectionHead,
  AdminCollapsibleSection,
  AdminHelper,
} from "./admin-form-shell";
const ProfileErrors = createContext<Record<string, string>>({});
type Profile = DestinationProfile | CultureProfile;
const lookupSchema = z.object({
  success: z.literal(true),
  data: z.object({
    items: z.array(
      z.object({
        id: referenceId,
        name: z.string().min(1).max(200),
        kind: z.string().optional(),
      }),
    ),
  }),
});
type Item = {
  id: string;
  name: string;
  kind?: string;
};
export function TaxonomyPicker({
  type,
  label,
  ids,
  onChange,
  onPendingChange,
}: {
  type: "AREA" | "COMMUNITY" | "CULTURE";
  label: string;
  ids: string[];
  onChange: (ids: string[]) => void;
  onPendingChange?: (v: boolean) => void;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("LOCALITY");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const attempt = useRef<{
    key: string;
    body: string;
  } | null>(null);

  const pendingRef = useRef(onPendingChange);
  pendingRef.current = onPendingChange;
  useEffect(() => {
    pendingRef.current?.(busy || uncertain);
    return () => pendingRef.current?.(false);
  }, [busy, uncertain]);

  const idsKey = ids.join(",");
  const names = useRef(new Map<string, string>());

  // Fetch items with abort controller & debounce
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");
      void fetchAuthWithTimeout(
        "/api/admin/content-taxonomy?" +
          new URLSearchParams({ type, q, ids: idsKey }),
        { signal: controller.signal, cache: "no-store" },
      )
        .then(async (r) => {
          if (!r.ok)
            throw Error("Không thể tải danh sách. Kiểm tra phiên Admin.");
          return lookupSchema.parse(await r.json()).data.items;
        })
        .then((rows) => {
          rows.forEach((item) => names.current.set(item.id, item.name));
          setItems(rows);
          setLoading(false);
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setError(
              e instanceof Error ? e.message : "Không thể tải danh sách.",
            );
            setLoading(false);
          }
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [type, q, idsKey, reload]);

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  async function create() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const body = JSON.stringify({
        type,
        name: name.trim(),
        ...(type === "AREA" ? { kind } : {}),
      });
      if (!attempt.current || (!uncertain && attempt.current.body !== body))
        attempt.current = { key: createIdempotencyKey(), body };
      const result = await sendIdempotentMutation<Item>(
        "/api/admin/content-taxonomy",
        {
          idempotencyKey: attempt.current.key,
          init: {
            method: "POST",
            signal: AbortSignal.timeout(15000),
            headers: { "Content-Type": "application/json" },
            body: attempt.current.body,
          },
        },
      );
      if (
        result.status === "SUCCESS" &&
        z
          .object({ id: referenceId, name: z.string().min(1).max(200) })
          .safeParse(result.data).success
      ) {
        names.current.set(result.data.id, result.data.name);
        onChange([...new Set([...ids, result.data.id])]);
        attempt.current = null;
        setName("");
        setUncertain(false);
        setIsCreateOpen(false);
        setReload((v) => v + 1);
      } else if (result.status === "FAILED") {
        attempt.current = null;
        setUncertain(false);
        setError(result.error.message);
      } else {
        setUncertain(true);
        setError("Chưa xác định kết quả. Thử lại giữ nguyên tên và key.");
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  // Combined selectable rows (current query results + selected items not in current results)
  const allDisplayItems = [
    ...items,
    ...ids
      .filter((id) => !items.some((i) => i.id === id))
      .map((id) => ({
        id,
        name: names.current.get(id) ?? "Đang tải tên mục đã chọn…",
      })),
  ];

  // Contextual copy
  const entityConfig = {
    AREA: {
      desc: "Nội dung này thuộc địa phương hoặc vùng văn hóa nào?",
      placeholder: "Tìm địa phương, huyện, xã hoặc vùng văn hóa...",
      empty: "Không tìm thấy địa phương phù hợp.",
      createLabel: "+ Thêm địa phương chưa có",
      dialogTitle: "Thêm địa phương / vùng văn hóa mới",
    },
    COMMUNITY: {
      desc: "Nội dung này gắn với cộng đồng dân tộc nào?",
      placeholder: "Tìm cộng đồng dân tộc (H'Mông, Tày, Dao, Lô Lô...)...",
      empty: "Không tìm thấy cộng đồng dân tộc phù hợp.",
      createLabel: "+ Thêm cộng đồng chưa có",
      dialogTitle: "Thêm cộng đồng dân tộc mới",
    },
    CULTURE: {
      desc: "Điểm đến này liên quan đến nội dung văn hóa nào?",
      placeholder: "Tìm hồ sơ văn hóa liên quan...",
      empty: "Không tìm thấy hồ sơ văn hóa phù hợp.",
      createLabel: "",
      dialogTitle: "",
    },
  }[type];

  // Duplicate check for dialog
  const isDuplicateName =
    name.trim().length > 0 &&
    allDisplayItems.some(
      (item) => item.name.toLowerCase() === name.trim().toLowerCase(),
    );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "Enter") {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev < allDisplayItems.length - 1 ? prev + 1 : 0,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev > 0 ? prev - 1 : allDisplayItems.length - 1,
      );
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      const item = allDisplayItems[activeIndex];
      if (item) {
        const isSelected = ids.includes(item.id);
        if (isSelected) {
          onChange(ids.filter((id) => id !== item.id));
        } else if (ids.length < 30) {
          onChange([...ids, item.id]);
        }
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  const toggle = (id: string) => {
    if (ids.includes(id)) onChange(ids.filter((v) => v !== id));
    else if (ids.length < 30) onChange([...ids, id]);
  };
  const query = q.trim();
  const exactMatch = allDisplayItems.some((item) => item.name.toLowerCase() === query.toLowerCase());
  const canCreate = type !== "CULTURE" && query.length > 0 && !exactMatch && !loading;

  // Token field (owner 2026-12-01): chosen items sit inside the field as removable tokens; the list marks them with a
  // check; "Thêm …" appears only for a name that is not in the list yet. Browser autofill is off on this search box.
  return (
    <div className="af-field af-taxonomy-picker" ref={containerRef}>
      <div className="af-field-header" style={{ marginBottom: 6 }}>
        <label htmlFor={uid} className="af-label" style={{ marginBottom: 2 }}>
          {label}{" "}
          <span className="af-label-optional" aria-hidden="true">
            Tùy chọn
          </span>
        </label>
      </div>

      <div className="af-combobox">
        <div
          className={`af-combobox-trigger af-token-field${isOpen ? " is-focused" : ""}`}
          onClick={() => {
            setIsOpen(true);
            inputRef.current?.focus();
          }}
        >
          {ids.map((id) => {
            const chosen = names.current.get(id) ?? "…";
            return (
              <span key={id} className="af-token">
                <span className="af-token-label">{chosen}</span>
                <button
                  type="button"
                  className="af-token-remove"
                  aria-label={`Bỏ ${chosen}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(ids.filter((v) => v !== id));
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            );
          })}
          <input
            id={uid}
            ref={inputRef}
            className="af-combobox-input"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setIsOpen(true);
              setActiveIndex(-1);
            }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !q && ids.length > 0) {
                e.preventDefault();
                onChange(ids.slice(0, -1));
                return;
              }
              if (e.key === "Enter" && activeIndex < 0 && canCreate) {
                e.preventDefault();
                setName(query);
                setIsCreateOpen(true);
                return;
              }
              handleKeyDown(e);
            }}
            maxLength={200}
            role="combobox"
            autoComplete="off"
            name={`${uid}-search`}
            spellCheck={false}
            aria-expanded={isOpen}
            aria-autocomplete="list"
            aria-controls={`${uid}-listbox`}
            placeholder={ids.length ? "Thêm…" : entityConfig.placeholder}
          />
          {loading ? (
            <LoaderCircle size={15} className="af-spinner" aria-label="Đang tìm kiếm" style={{ color: "var(--af-muted)", flexShrink: 0 }} />
          ) : (
            <ChevronDown size={16} aria-hidden="true" style={{ color: "var(--af-muted)", flexShrink: 0, transform: isOpen ? "rotate(180deg)" : undefined, transition: "transform 0.15s" }} />
          )}
        </div>

        {isOpen && (
          <div
            id={`${uid}-listbox`}
            role="listbox"
            aria-label={label}
            aria-multiselectable="true"
            className="af-combobox-panel"
          >
            {loading && items.length === 0 && (
              <div className="af-combobox-loading" role="status">
                Đang tải danh sách…
              </div>
            )}

            {error && (
              <div className="af-combobox-error" role="alert">
                <p style={{ margin: "0 0 6px" }}>{error}</p>
                <button
                  type="button"
                  className="af-btn"
                  style={{ minHeight: 30, padding: "4px 10px", fontSize: 12 }}
                  onClick={() => setReload((v) => v + 1)}
                >
                  Thử tải lại
                </button>
              </div>
            )}

            {!loading && !error && allDisplayItems.length === 0 && !canCreate && (
              <div className="af-combobox-empty">{entityConfig.empty}</div>
            )}

            {allDisplayItems.map((item, idx) => {
              const isSelected = ids.includes(item.id);
              const isOverLimit = !isSelected && ids.length >= 30;
              const isRegion = "kind" in item && item.kind === "REGION";
              return (
                <div
                  key={item.id}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={isOverLimit}
                  className={`af-combobox-option${idx === activeIndex ? " is-active" : ""}${isSelected ? " is-selected" : ""}`}
                  style={{ opacity: isOverLimit ? 0.5 : 1 }}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActiveIndex(idx)}
                  onClick={() => !isOverLimit && toggle(item.id)}
                >
                  <span className="af-combobox-check" aria-hidden="true">
                    {isSelected ? <Check size={15} /> : <span style={{ display: "inline-block", width: 15 }} />}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>{item.name}</span>
                  {isRegion && <span className="af-option-note">Vùng văn hóa</span>}
                </div>
              );
            })}

            {canCreate && (
              <div
                role="option"
                aria-selected={false}
                className="af-combobox-option af-combobox-create"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setName(query);
                  setIsCreateOpen(true);
                }}
              >
                <Plus size={15} aria-hidden="true" />
                <span>Thêm &quot;{query}&quot; vào danh mục</span>
              </div>
            )}
          </div>
        )}
      </div>

      <p className="af-helper" style={{ margin: "6px 0 0" }}>
        {entityConfig.desc}
        {ids.length >= 30 ? " Đã chọn tối đa 30 mục." : ""}
      </p>

      {/* ── Safe Create Modal Dialog ───────────────────────────────────────── */}
      {type !== "CULTURE" && (
        <div
          className="af-create-taxonomy-wrap"
          style={{ display: isCreateOpen ? "block" : "none" }}
        >
          <div
            className="af-modal-backdrop"
            role="presentation"
            onClick={() => {
              if (!busy) setIsCreateOpen(false);
            }}
          >
            <div
              className="af-modal-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby={`${uid}-dialog-title`}
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 480 }}
            >
              <div className="af-modal-header">
                <div>
                  <h2 id={`${uid}-dialog-title`} style={{ fontSize: 17 }}>
                    {entityConfig.dialogTitle}
                  </h2>
                  <p className="af-modal-desc" style={{ fontSize: 12.5, margin: 0 }}>
                    Thêm vào danh mục dùng chung của hệ thống.
                  </p>
                </div>
                <button
                  type="button"
                  className="af-modal-close"
                  disabled={busy}
                  onClick={() => setIsCreateOpen(false)}
                  aria-label="Đóng hộp thoại"
                >
                  ×
                </button>
              </div>

              <div className="af-modal-content">
                {/* Independent mutation warning */}
                <div
                  className="af-alert af-alert-warning"
                  style={{ fontSize: 12, lineHeight: 1.5, marginBottom: 14 }}
                >
                  <div>
                    <strong>Lưu ý quan trọng:</strong> Mục mới sẽ được lưu trực
                    tiếp vào danh mục chung của hệ thống ngay khi xác nhận (độc
                    lập với việc lưu hồ sơ này). Nếu sau đó bạn bấm Hủy hồ sơ,
                    mục danh mục này vẫn tồn tại.
                  </div>
                </div>

                <div className="af-field">
                  <label htmlFor={`${uid}-new`} className="af-label">
                    Tên mới <span className="af-label-required">*</span>
                  </label>
                  <input
                    id={`${uid}-new`}
                    className="af-input"
                    maxLength={200}
                    value={name}
                    disabled={busy || uncertain}
                    placeholder={
                      type === "AREA"
                        ? "Ví dụ: Huyện Mèo Vạc, Xã Sủng Là..."
                        : "Ví dụ: Người Lô Lô Chải, Người Cờ Lao..."
                    }
                    onChange={(e) => setName(e.target.value)}
                  />
                  {isDuplicateName && (
                    <p className="af-error" style={{ fontSize: 12, marginTop: 4 }}>
                      ⚠️ Đã có mục mang tên này trong danh mục. Hãy kiểm tra lại
                      để tránh tạo trùng lặp.
                    </p>
                  )}
                </div>

                {type === "AREA" && (
                  <div className="af-field">
                    <label htmlFor={`${uid}-kind`} className="af-label">
                      Loại địa bàn
                    </label>
                    <select
                      id={`${uid}-kind`}
                      className="af-select"
                      value={kind}
                      disabled={busy || uncertain}
                      onChange={(e) => setKind(e.target.value)}
                    >
                      <option value="LOCALITY">
                        Địa phương hành chính (Huyện / Thị xã / Xã / Thôn)
                      </option>
                      <option value="REGION">
                        Vùng văn hóa (Vùng Cao nguyên đá, Vùng Đồng Văn...)
                      </option>
                    </select>
                  </div>
                )}

                {error && (
                  <p className="af-error" role="alert" style={{ fontSize: 12.5 }}>
                    {error}
                  </p>
                )}
              </div>

              <div className="af-modal-footer">
                <button
                  type="button"
                  className="af-btn"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setIsCreateOpen(false);
                  }}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className="af-btn af-btn-primary"
                  disabled={
                    busy || (!name.trim() && !uncertain) || ids.length >= 30
                  }
                  onClick={() => void create()}
                >
                  {busy
                    ? "Đang tạo…"
                    : uncertain
                      ? "Thử lại cùng key"
                      : "Tạo và chọn"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function TextField({
  label,
  value,
  onChange,
  max = 2000,
  multiline = false,
  fieldPath,
}: {
  fieldPath?: string;
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  max?: number;
  multiline?: boolean;
}) {
  const id = useId();
  const errors = useContext(ProfileErrors);
  const error = fieldPath ? errors[fieldPath] : undefined;
  const attrs = {
    "data-field-path": fieldPath,
    "aria-invalid": !!error,
    "aria-describedby": error ? id + "-error" : undefined,
  };
  return (
    <div className="af-field" style={{ marginBottom: 14 }}>
      <label htmlFor={id} className="af-label" style={{ marginBottom: 6 }}>
        {label}
        {!label.includes("*") && (
          <span className="af-label-optional" aria-hidden="true">
            Tùy chọn
          </span>
        )}
      </label>
      {multiline ? (
        <Textarea
          {...attrs}
          className="af-textarea"
          style={{ minHeight: 90, resize: "vertical" }}
          id={id}
          rows={3}
          value={value ?? ""}
          maxLength={max}
          placeholder={
            multiline
              ? "Nhập theo tài liệu đã kiểm chứng; để trống nếu chưa có dữ liệu."
              : "Để trống nếu chưa có dữ liệu"
          }
          onChange={(e) => onChange(e.target.value || null)}
        />
      ) : (
        <input
          {...attrs}
          className="af-input"
          id={id}
          value={value ?? ""}
          maxLength={max}
          placeholder={
            multiline
              ? "Nhập theo tài liệu đã kiểm chứng; để trống nếu chưa có dữ liệu."
              : "Để trống nếu chưa có dữ liệu"
          }
          onChange={(e) => onChange(e.target.value || null)}
        />
      )}
      {error && (
        <p id={id + "-error"} className="af-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Rights({
  label,
  value,
  onChange,
}: {
  label: string;
  value: "UNKNOWN" | "APPROVED" | "REJECTED";
  onChange: (v: "UNKNOWN" | "APPROVED" | "REJECTED") => void;
}) {
  const id = useId();
  return (
    <div className="af-field" style={{ marginBottom: 14 }}>
      <label htmlFor={id} className="af-label" style={{ marginBottom: 6 }}>
        {label}
      </label>
      <select
        id={id}
        className="af-select"
        value={value}
        onChange={(e) => onChange(e.target.value as typeof value)}
      >
        <option value="UNKNOWN">Chưa xác minh</option>
        <option value="APPROVED">Đã duyệt có bằng chứng</option>
        <option value="REJECTED">Không được phép</option>
      </select>
    </div>
  );
}

/**
 * Culture form (owner 2026-12-01): a source is just its name and link, one row each, the first being the article's main
 * source. Other source fields keep their stored values; they are no longer edited here.
 */
function SimpleSourceEditor({
  value,
  onChange,
  sectionId,
}: {
  sectionId?: string;
  value: ContentSourceInput[];
  onChange: (v: ContentSourceInput[]) => void;
}) {
  const change = (index: number, patch: Partial<ContentSourceInput>) =>
    onChange(value.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const add = () => onChange([...value, { ...sourceSchema.parse({ title: "Nguồn mới" }), title: "" }]);
  return (
    <AdminCollapsibleSection
      id={sectionId || "sources"}
      icon={ShieldCheck}
      title="Nguồn"
      description="Tên và đường dẫn bài gốc. Nguồn đầu tiên là nguồn chính hiện trên thẻ bài."
      badge="optional"
      summary={value.length ? `${value.length} nguồn · ${value[0]?.title || "chưa đặt tên"}` : "Chưa có nguồn"}
    >
      {value.length > 0 && (
        <div className="af-source-rows">
          <div className="af-source-row af-source-row-head" aria-hidden="true">
            <span>Tên nguồn</span>
            <span>Đường dẫn (URL)</span>
            <span />
          </div>
          {value.map((s, i) => (
            <div key={i} className="af-source-row">
              <input
                className="af-input"
                aria-label={`Tên nguồn ${i + 1}`}
                value={s.title}
                maxLength={300}
                autoComplete="off"
                placeholder="Ví dụ: Nhân Dân – Khâu Vai lãng mạn chợ tình"
                aria-invalid={!s.title.trim()}
                onChange={(e) => change(i, { title: e.target.value })}
              />
              <input
                className="af-input"
                type="url"
                inputMode="url"
                aria-label={`URL nguồn ${i + 1}`}
                value={s.url ?? ""}
                maxLength={2000}
                autoComplete="off"
                placeholder="https://…"
                onChange={(e) => change(i, { url: e.target.value.trim() ? e.target.value : null })}
              />
              <button
                type="button"
                className="af-source-remove"
                aria-label={`Bỏ nguồn ${s.title || i + 1}`}
                title="Bỏ nguồn"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <X size={16} aria-hidden="true" />
              </button>
              {i === 0 && <span className="af-source-main">Nguồn chính</span>}
            </div>
          ))}
        </div>
      )}
      <button
        type="button"
        className={value.length ? "af-btn" : "af-btn af-btn-primary"}
        disabled={value.length >= 30}
        onClick={add}
        style={{ display: "inline-flex", gap: 6, marginTop: value.length ? 10 : 0 }}
      >
        <Plus size={15} aria-hidden="true" /> Thêm nguồn
      </button>
    </AdminCollapsibleSection>
  );
}

function SourceEditor({
  value,
  onChange,
  sectionId,
}: {
  sectionId?: string;
  value: ContentSourceInput[];
  onChange: (v: ContentSourceInput[]) => void;
}) {
  const [openIndices, setOpenIndices] = useState<Set<number>>(
    () => new Set(value.length > 0 ? [0] : []),
  );
  const toggleItem = (idx: number) => {
    setOpenIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };
  const change = (index: number, patch: Partial<ContentSourceInput>) =>
    onChange(value.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const addSource = () => {
    const newIdx = value.length;
    onChange([
      ...value,
      { ...sourceSchema.parse({ title: "Nguồn mới" }), title: "" },
    ]);
    setOpenIndices((prev) => new Set([...prev, newIdx]));
  };

  return (
    <AdminCollapsibleSection
      id={sectionId || "sources"}
      icon={ShieldCheck}
      title="Nguồn và kiểm duyệt"
      description="Thêm tài liệu hoặc cơ quan phát hành dùng để kiểm chứng. Các quyền cần được xác minh riêng."
      badge="optional"
      summary={`${value.length} nguồn tham khảo`}
    >
      <AdminHelper>
        Ba quyền kiểm duyệt hoạt động hoàn toàn độc lập. Chỉ chọn &quot;Đã duyệt&quot; khi có quyết định và bằng chứng văn bản; quyền hiển thị trên website không tự động cấp phép cho AI lập chỉ mục hay sinh nội dung.
      </AdminHelper>
      {value.length === 0 ? (
        <div className="af-empty-card">
          <ShieldCheck
            size={36}
            style={{ color: "var(--af-muted)", marginBottom: 8 }}
            aria-hidden="true"
          />
          <p style={{ margin: "0 0 4px", fontWeight: 650, fontSize: 14 }}>
            Chưa có nguồn kiểm chứng
          </p>
          <p
            style={{
              margin: "0 0 14px",
              color: "var(--af-muted)",
              fontSize: 12.5,
            }}
          >
            Thêm tài liệu, cổng thông tin hoặc ấn phẩm chính thức dùng để đối chiếu thông tin.
          </p>
          <button
            type="button"
            className="af-btn af-btn-primary"
            onClick={addSource}
          >
            <Plus size={15} aria-hidden="true" /> Thêm nguồn
          </button>
        </div>
      ) : (
        <div className="af-source-list">
          {value.map((s, i) => {
            const isOpen = openIndices.has(i);
            return (
              <div key={i} className="af-source-item-card">
                <div
                  className="af-source-item-header"
                  onClick={() => toggleItem(i)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleItem(i);
                    }
                  }}
                  aria-expanded={isOpen}
                >
                  <div className="af-source-item-header-info">
                    <div className="af-source-item-meta">
                      <strong>{s.title || `Nguồn ${i + 1}`}</strong>
                      <span>
                        {s.publisher ||
                          s.author ||
                          (s.url ? s.url : "Chưa có đơn vị/tác giả")}
                      </span>
                      <div className="af-source-item-badges">
                        <span
                          className={`af-badge af-badge-${s.websiteRights === "APPROVED" ? "approved" : s.websiteRights === "REJECTED" ? "rejected" : "unknown"}`}
                          style={{ fontSize: 11 }}
                        >
                          Web:{" "}
                          {s.websiteRights === "APPROVED"
                            ? "Duyệt"
                            : s.websiteRights === "REJECTED"
                              ? "Từ chối"
                              : "Chưa rõ"}
                        </span>
                        <span
                          className={`af-badge af-badge-${s.indexingRights === "APPROVED" ? "approved" : s.indexingRights === "REJECTED" ? "rejected" : "unknown"}`}
                          style={{ fontSize: 11 }}
                        >
                          RAG:{" "}
                          {s.indexingRights === "APPROVED"
                            ? "Duyệt"
                            : s.indexingRights === "REJECTED"
                              ? "Từ chối"
                              : "Chưa rõ"}
                        </span>
                        <span
                          className={`af-badge af-badge-${s.openAiRights === "APPROVED" ? "approved" : s.openAiRights === "REJECTED" ? "rejected" : "unknown"}`}
                          style={{ fontSize: 11 }}
                        >
                          AI:{" "}
                          {s.openAiRights === "APPROVED"
                            ? "Duyệt"
                            : s.openAiRights === "REJECTED"
                              ? "Từ chối"
                              : "Chưa rõ"}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div
                    className="af-source-item-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="af-btn"
                      style={{ padding: "4px 10px", minHeight: 30, fontSize: 12 }}
                      onClick={() => toggleItem(i)}
                    >
                      {isOpen ? "Thu gọn" : "Chỉnh sửa"}
                    </button>
                    <button
                      type="button"
                      className="af-btn"
                      style={{
                        padding: "4px 10px",
                        minHeight: 30,
                        fontSize: 12,
                        color: "var(--af-error)",
                      }}
                      onClick={() => {
                        if (
                          (!s.title && !s.url) ||
                          window.confirm(
                            "Bỏ nguồn này khỏi biểu mẫu? Thay đổi chỉ có hiệu lực sau khi lưu.",
                          )
                        ) {
                          onChange(value.filter((_, j) => j !== i));
                        }
                      }}
                    >
                      Bỏ nguồn
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div className="af-source-item-body">
                    <div className="af-grid-2">
                      <TextField
                        fieldPath={`profile.sources.${i}.title`}
                        label="Tên nguồn *"
                        max={300}
                        value={s.title}
                        onChange={(v) => change(i, { title: v ?? "" })}
                      />
                      <TextField
                        fieldPath={`profile.sources.${i}.url`}
                        label="URL nguồn HTTPS"
                        value={s.url}
                        onChange={(v) => change(i, { url: v })}
                      />
                    </div>
                    <div className="af-grid-3">
                      <TextField
                        fieldPath={`profile.sources.${i}.author`}
                        label="Tác giả"
                        max={200}
                        value={s.author}
                        onChange={(v) => change(i, { author: v })}
                      />
                      <TextField
                        fieldPath={`profile.sources.${i}.publisher`}
                        label="Đơn vị công bố"
                        max={200}
                        value={s.publisher}
                        onChange={(v) => change(i, { publisher: v })}
                      />
                      <TextField
                        fieldPath={`profile.sources.${i}.publishedOn`}
                        label="Ngày công bố (YYYY-MM-DD)"
                        max={10}
                        value={s.publishedOn}
                        onChange={(v) => change(i, { publishedOn: v })}
                      />
                    </div>
                    <TextField
                      fieldPath={`profile.sources.${i}.claim`}
                      label="Thông tin được nguồn này xác minh"
                      value={s.claim}
                      multiline
                      onChange={(v) => change(i, { claim: v })}
                    />
                    <div
                      style={{
                        marginTop: 14,
                        paddingTop: 14,
                        borderTop: "1px dashed var(--af-line)",
                      }}
                    >
                      <p
                        style={{
                          fontSize: 12.5,
                          fontWeight: 650,
                          color: "var(--af-ink)",
                          marginBottom: 4,
                        }}
                      >
                        Phân quyền khai thác dữ liệu
                      </p>
                      <AdminHelper>
                        Ba quyền độc lập. Hiển thị trên website KHÔNG đồng nghĩa được đưa vào cơ sở hỏi đáp RAG hay chia sẻ với OpenAI.
                      </AdminHelper>
                      <div className="af-grid-3" style={{ marginTop: 12 }}>
                        <Rights
                          label="Quyền dùng website"
                          value={s.websiteRights}
                          onChange={(v) => change(i, { websiteRights: v })}
                        />
                        <Rights
                          label="Quyền lập chỉ mục cho hỏi đáp (RAG)"
                          value={s.indexingRights}
                          onChange={(v) => change(i, { indexingRights: v })}
                        />
                        <Rights
                          label="Quyền chia sẻ nội dung với AI (OpenAI)"
                          value={s.openAiRights}
                          onChange={(v) => change(i, { openAiRights: v })}
                        />
                      </div>
                      <TextField
                        fieldPath={`profile.sources.${i}.rightsEvidence`}
                        label="Bằng chứng / quyết định quyền"
                        value={s.rightsEvidence}
                        multiline
                        onChange={(v) => change(i, { rightsEvidence: v })}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="af-btn"
            disabled={value.length >= 30}
            onClick={addSource}
            style={{ display: "inline-flex", gap: 6, marginTop: 8 }}
          >
            <Plus size={16} aria-hidden="true" /> Thêm nguồn
          </button>
        </div>
      )}
    </AdminCollapsibleSection>
  );
}

export type MediaUploadResult = { ok: true; url: string } | { ok: false; message: string };

function MediaEditor({
  value,
  onChange,
  sectionId,
  onUpload,
}: {
  sectionId?: string;
  value: ContentMediaInput[];
  onChange: (v: ContentMediaInput[]) => void;
  /** When set, Admins can upload image files; the returned URL is added as a new image. */
  onUpload?: (file: File) => Promise<MediaUploadResult>;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadFiles = async (files: FileList | null) => {
    if (!onUpload || !files?.length) return;
    setUploading(true);
    setUploadError("");
    let next = [...value];
    for (const file of [...files].slice(0, Math.max(0, 20 - next.length))) {
      const result = await onUpload(file);
      if (!result.ok) { setUploadError(`${file.name}: ${result.message}`); continue; }
      if (next.some((m) => m.url === result.url)) continue;
      next = [...next, { ...mediaSchema.parse({ url: result.url, alt: file.name.replace(/\.[^.]+$/u, "").slice(0, 300) || "Ảnh" }) }];
      onChange(next);
    }
    setUploading(false);
    if (fileInput.current) fileInput.current.value = "";
  };
  const uploadButton = onUpload ? (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple
        hidden
        onChange={(e) => void uploadFiles(e.target.files)}
      />
      <button
        type="button"
        className="af-btn af-btn-primary"
        disabled={uploading || value.length >= 20}
        onClick={() => fileInput.current?.click()}
        style={{ display: "inline-flex", gap: 6 }}
      >
        {uploading ? <LoaderCircle size={15} className="af-spinner" aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
        {uploading ? "Đang tải ảnh…" : "Tải ảnh lên"}
      </button>
    </>
  ) : null;
  const [openIndices, setOpenIndices] = useState<Set<number>>(
    () => new Set(value.length > 0 ? [0] : []),
  );
  const toggleItem = (idx: number) => {
    setOpenIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };
  const change = (index: number, patch: Partial<ContentMediaInput>) =>
    onChange(value.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const addMedia = () => {
    const newIdx = value.length;
    onChange([
      ...value,
      {
        ...mediaSchema.parse({
          url: "https://example.org/image",
          alt: "Ảnh mới",
        }),
        url: "",
        alt: "",
      },
    ]);
    setOpenIndices((prev) => new Set([...prev, newIdx]));
  };

  return (
    <AdminCollapsibleSection
      id={sectionId || "media"}
      icon={Images}
      title="Hình ảnh"
      description={onUpload ? "Tải ảnh lên hoặc dán URL ảnh. Ảnh đầu tiên là ảnh bìa." : "Thêm URL ảnh, mô tả và bằng chứng quyền sử dụng; URL ảnh không chứng minh quyền sở hữu."}
      badge="optional"
      summary={`${value.length} ảnh${value.some((m) => m.isCover) ? " • Đã có ảnh đại diện" : ""}`}
    >
      <AdminHelper>
        {onUpload
          ? "Ảnh tải lên từ máy hiện công khai ngay. Ảnh dán bằng URL chỉ hiện khi quyền sử dụng đã duyệt (kèm bằng chứng). Ảnh đầu tiên (hoặc ảnh được đặt làm đại diện) là ảnh bìa; thứ tự các mục là thứ tự hiển thị."
          : "Nhập URL ảnh HTTPS và nguồn. Chưa hỗ trợ upload file nhị phân. Thứ tự các mục là thứ tự hiển thị thư viện; tối đa một ảnh đại diện."}
      </AdminHelper>
      {uploadError && <p className="af-error" role="alert">{uploadError}</p>}
      {value.length === 0 ? (
        <div className="af-empty-card">
          <Images
            size={36}
            style={{ color: "var(--af-muted)", marginBottom: 8 }}
            aria-hidden="true"
          />
          <p style={{ margin: "0 0 4px", fontWeight: 650, fontSize: 14 }}>
            Chưa có hình ảnh
          </p>
          <p
            style={{
              margin: "0 0 14px",
              color: "var(--af-muted)",
              fontSize: 12.5,
            }}
          >
            Thêm ảnh chất lượng cao kèm mô tả để hiển thị trên website.
          </p>
          <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            {uploadButton}
            <button
              type="button"
              className={onUpload ? "af-btn" : "af-btn af-btn-primary"}
              onClick={addMedia}
            >
              <Plus size={15} aria-hidden="true" /> {onUpload ? "Dán URL ảnh" : "Thêm ảnh"}
            </button>
          </div>
        </div>
      ) : (
        <div className="af-media-list">
          {value.map((m, i) => {
            const isOpen = openIndices.has(i);
            return (
              <div key={i} className="af-media-item-card">
                <div
                  className="af-media-item-header"
                  onClick={() => toggleItem(i)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleItem(i);
                    }
                  }}
                  aria-expanded={isOpen}
                >
                  <div className="af-media-item-header-info">
                    {m.url && publicHttpsUrl.safeParse(m.url).success ? (
                      <img
                        src={m.url}
                        alt=""
                        className="af-media-thumb-mini"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="af-media-thumb-placeholder">
                        <Images size={20} aria-hidden="true" />
                      </div>
                    )}
                    <div className="af-media-item-meta">
                      <strong>
                        Ảnh {i + 1}
                        {m.caption ? `: ${m.caption}` : m.alt ? `: ${m.alt}` : ""}
                      </strong>
                      <div className="af-media-item-badges">
                        {m.isCover && (
                          <span
                            className="af-badge af-badge-visible"
                            style={{ fontSize: 11 }}
                          >
                            Ảnh đại diện
                          </span>
                        )}
                        <span
                          className={`af-badge af-badge-${m.websiteRights === "APPROVED" ? "approved" : m.websiteRights === "REJECTED" ? "rejected" : "unknown"}`}
                          style={{ fontSize: 11 }}
                        >
                          {m.websiteRights === "APPROVED"
                            ? "Quyền: Đã duyệt"
                            : m.websiteRights === "REJECTED"
                              ? "Quyền: Từ chối"
                              : "Quyền: Chưa xác minh"}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div
                    className="af-media-item-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="af-btn"
                      style={{ padding: "4px 8px", minHeight: 30 }}
                      disabled={i === 0}
                      title="Chuyển lên trước"
                      onClick={() => {
                        const next = [...value];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        onChange(next);
                      }}
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="af-btn"
                      style={{ padding: "4px 8px", minHeight: 30 }}
                      disabled={i === value.length - 1}
                      title="Chuyển xuống sau"
                      onClick={() => {
                        const next = [...value];
                        [next[i], next[i + 1]] = [next[i + 1], next[i]];
                        onChange(next);
                      }}
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="af-btn"
                      style={{ padding: "4px 10px", minHeight: 30, fontSize: 12 }}
                      onClick={() => toggleItem(i)}
                    >
                      {isOpen ? "Thu gọn" : "Chỉnh sửa"}
                    </button>
                    <button
                      type="button"
                      className="af-btn"
                      style={{
                        padding: "4px 10px",
                        minHeight: 30,
                        fontSize: 12,
                        color: "var(--af-error)",
                      }}
                      onClick={() => {
                        if (
                          !m.url ||
                          window.confirm("Bỏ ảnh này khỏi biểu mẫu?")
                        ) {
                          onChange(value.filter((_, j) => j !== i));
                        }
                      }}
                    >
                      Bỏ ảnh
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div className="af-media-item-body">
                    <AdminImagePreview url={m.url} alt={m.alt} />
                    <div className="af-grid-2">
                      <TextField
                        fieldPath={`profile.media.${i}.url`}
                        label="URL ảnh *"
                        value={m.url}
                        onChange={(v) => change(i, { url: v ?? "" })}
                      />
                      <TextField
                        fieldPath={`profile.media.${i}.alt`}
                        label="Mô tả ảnh cho trình đọc màn hình *"
                        max={300}
                        value={m.alt}
                        onChange={(v) => change(i, { alt: v ?? "" })}
                      />
                    </div>
                    <div className="af-grid-2">
                      <TextField
                        fieldPath={`profile.media.${i}.caption`}
                        label="Chú thích"
                        max={1000}
                        value={m.caption}
                        onChange={(v) => change(i, { caption: v })}
                      />
                      <div
                        className="af-field"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          minHeight: 44,
                          marginTop: 22,
                        }}
                      >
                        <label
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            cursor: "pointer",
                            fontSize: 13,
                            fontWeight: 600,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={m.isCover}
                            onChange={(e) =>
                              onChange(
                                value.map((item, j) => ({
                                  ...item,
                                  isCover: j === i && e.target.checked,
                                })),
                              )
                            }
                          />
                          Đặt làm ảnh đại diện (Cover)
                        </label>
                      </div>
                    </div>
                    <div
                      style={{
                        marginTop: 14,
                        paddingTop: 14,
                        borderTop: "1px dashed var(--af-line)",
                      }}
                    >
                      <p
                        style={{
                          fontSize: 12.5,
                          fontWeight: 650,
                          color: "var(--af-muted)",
                          marginBottom: 12,
                        }}
                      >
                        Bản quyền &amp; Nguồn gốc ảnh
                      </p>
                      <div className="af-grid-2">
                        <TextField
                          fieldPath={`profile.media.${i}.author`}
                          label="Tác giả ảnh"
                          max={200}
                          value={m.author}
                          onChange={(v) => change(i, { author: v })}
                        />
                        <TextField
                          fieldPath={`profile.media.${i}.sourceUrl`}
                          label="URL nguồn ảnh"
                          value={m.sourceUrl}
                          onChange={(v) => change(i, { sourceUrl: v })}
                        />
                      </div>
                      <Rights
                        label="Quyền sử dụng ảnh trên website"
                        value={m.websiteRights}
                        onChange={(v) => change(i, { websiteRights: v })}
                      />
                      <TextField
                        fieldPath={`profile.media.${i}.rightsEvidence`}
                        label="Bằng chứng quyền ảnh"
                        value={m.rightsEvidence}
                        multiline
                        onChange={(v) => change(i, { rightsEvidence: v })}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {uploadButton}
            <button
              type="button"
              className="af-btn"
              disabled={value.length >= 20}
              onClick={addMedia}
              style={{ display: "inline-flex", gap: 6 }}
            >
              <Plus size={16} aria-hidden="true" /> {onUpload ? "Dán URL ảnh" : "Thêm ảnh"}
            </button>
          </div>
        </div>
      )}
    </AdminCollapsibleSection>
  );
}
export default function ContentProfileEditor({
  profile,
  onChange,
  errors = {},
  content,
  relatedDestinations,
  legacySources,
  onPendingChange,
  basicFields,
  locationFields,
  durationSection,
  openingHoursSection,
  sectionPrefix,
  hideBasic = false,
  hideLocation = false,
  hideGeo = false,
  hideCommunity = false,
  simpleSources = false,
  onUploadImage,
  leadingSections,
  locationSection,
}: {
  /** Culture form (owner 2026-12-01): no geographic-scope section; the community picker lives in the basic section. */
  hideGeo?: boolean;
  hideCommunity?: boolean;
  /** Sources as name + link rows only (culture form, owner 2026-12-01). */
  simpleSources?: boolean;
  onUploadImage?: (file: File) => Promise<MediaUploadResult>;
  leadingSections?: ReactNode;
  locationSection?: ReactNode;
  sectionPrefix?: string;
  hideBasic?: boolean;
  hideLocation?: boolean;
  profile: Profile;
  onChange: (v: Profile) => void;
  errors?: Record<string, string>;
  content?: ReactNode;
  relatedDestinations?: ReactNode;
  legacySources?: ReactNode;
  onPendingChange?: (v: boolean) => void;
  basicFields?: ReactNode;
  locationFields?: ReactNode;
  durationSection?: ReactNode;
  openingHoursSection?: ReactNode;
}) {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const setAreaPending = useCallback(
    (value: boolean) =>
      setPending((p) => (p.area === value ? p : { ...p, area: value })),
    [],
  );
  const setCommunityPending = useCallback(
    (value: boolean) =>
      setPending((p) =>
        p.community === value ? p : { ...p, community: value },
      ),
    [],
  );
  const notifyRef = useRef(onPendingChange);
  notifyRef.current = onPendingChange;
  const anyPending = Object.values(pending).some(Boolean);
  useEffect(() => {
    notifyRef.current?.(anyPending);
    return () => notifyRef.current?.(false);
  }, [anyPending]);
  const patch = (v: Partial<Profile>) =>
    onChange({ ...profile, ...v } as Profile);
  const text = (
    key: keyof Profile,
    label: string,
    max = 2000,
    multiline = false,
  ) => (
    <TextField
      fieldPath={"profile." + key}
      key={key}
      label={label}
      value={profile[key] as string | null}
      max={max}
      multiline={multiline}
      onChange={(v) => patch({ [key]: v })}
    />
  );
  const destination = "aliases" in profile;
  const prefix = sectionPrefix ?? (destination ? "df" : "cf");
  return (
    <ProfileErrors.Provider value={errors}>
      <div
        id={destination ? "destination-profile" : "culture-profile"}
        tabIndex={-1}
      >
        {leadingSections}
        {Object.entries(errors)
          .filter(([k]) => k.startsWith("profile."))
          .map(([k, v]) => (
            <p key={k} className="destination-error" role="alert">
              {v}
            </p>
          ))}
        {!hideBasic && (
          <section className="af-section">
            <AdminSectionHead
              icon={BookOpen}
              title="Thông tin cơ bản"
              description="Mô tả và thông tin bổ sung của hồ sơ."
            />
            {basicFields}
            {text("shortDescription", "Mô tả ngắn", 1000, true)}
            {destination ? (
              <>
                <TextField
                  fieldPath="profile.aliases"
                  label="Tên gọi khác (mỗi dòng một tên)"
                  value={profile.aliases.join("\n")}
                  max={4000}
                  multiline
                  onChange={(v) =>
                    patch({ aliases: (v ?? "").split("\n").filter(Boolean) })
                  }
                />
                <TextField
                  fieldPath="profile.address"
                  label="Địa chỉ"
                  value={profile.address}
                  max={1000}
                  onChange={(v) => patch({ address: v })}
                />
              </>
            ) : (
              <>
                <TextField
                  fieldPath="profile.category"
                  label="Danh mục văn hóa"
                  value={profile.category}
                  max={200}
                  onChange={(v) => patch({ category: v })}
                />
              </>
            )}
          </section>
        )}
        {!hideGeo && <AdminCollapsibleSection
          id={prefix + "-geo"}
          icon={MapPinned}
          title="Phạm vi địa lý"
          description="Địa phương là đơn vị hành chính; vùng văn hóa có thể trải rộng qua nhiều địa phương. Khu vực tìm kiếm khác với địa chỉ cụ thể."
          badge="optional"
          summary={`${profile.areaIds.length} địa phương / vùng văn hóa`}
          hasError={Object.keys(errors).some((k) =>
            k.startsWith("profile.areaIds") || k === "profile.geographicScope",
          )}
        >
          {!destination && (
            <TextField
              fieldPath="profile.geographicScope"
              label="Mô tả phạm vi địa lý"
              value={profile.geographicScope}
              multiline
              onChange={(v) => patch({ geographicScope: v })}
            />
          )}
          <TaxonomyPicker
            type="AREA"
            onPendingChange={setAreaPending}
            label="Địa phương / vùng văn hóa"
            ids={profile.areaIds}
            onChange={(areaIds) => patch({ areaIds })}
          />
        </AdminCollapsibleSection>}
        {destination ? (
          <>
            {locationSection}
            {!hideLocation && (
              <section className="af-section">
                <AdminSectionHead
                  icon={MapPin}
                  title="Xác minh vị trí"
                  description="Phân biệt điểm mốc và cổng vào; chỉ xác nhận vị trí sau khi đối chiếu."
                />
                {locationFields}
                <TextField
                  fieldPath="profile.googleMapsUrl"
                  label="URL Google Maps"
                  value={profile.googleMapsUrl}
                  onChange={(v) =>
                    patch({ googleMapsUrl: v, locationVerified: false })
                  }
                />
                <TextField
                  fieldPath="profile.locationEvidence"
                  label="Bằng chứng xác nhận vị trí pin"
                  value={profile.locationEvidence}
                  multiline
                  onChange={(v) => patch({ locationEvidence: v })}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={profile.locationVerified}
                    onChange={(e) =>
                      patch({ locationVerified: e.target.checked })
                    }
                  />{" "}
                  Tôi đã đối chiếu tọa độ/pin với bản đồ và ghi bằng chứng
                </label>
              </section>
            )}
            {durationSection}
            {openingHoursSection}
            <AdminCollapsibleSection
              id={prefix + "-visit"}
              icon={Ticket}
              title="Thông tin tham quan"
              description="Để trống khi chưa có dữ liệu; Không áp dụng chỉ dùng khi tài liệu xác nhận trường này không phù hợp."
              badge="optional"
              summary={
                profile.ticketPrice
                  ? `Vé: ${profile.ticketPrice}`
                  : "Chưa có thông tin giá vé"
              }
              hasError={Object.keys(errors).some(
                (k) =>
                  k.startsWith("profile.ticket") ||
                  k === "profile.bestVisitTime" ||
                  k === "profile.visitNotes",
              )}
            >
              <TextField
                fieldPath="profile.ticketPrice"
                label="Giá vé (kèm đơn vị)"
                max={300}
                value={profile.ticketPrice}
                onChange={(v) =>
                  patch({ ticketPrice: v, ticketVerification: "UNKNOWN" })
                }
              />
              <div className="af-field" style={{ marginBottom: 14 }}>
                <label className="af-label" style={{ marginBottom: 6 }}>
                  Trạng thái xác minh giá vé
                </label>
                <select
                  aria-label="Trạng thái xác minh giá vé"
                  className="af-select"
                  value={profile.ticketVerification}
                  onChange={(e) =>
                    patch({
                      ticketVerification: e.target
                        .value as DestinationProfile["ticketVerification"],
                    })
                  }
                >
                  <option value="UNKNOWN">Chưa xác minh</option>
                  <option value="VERIFIED">Đã xác minh</option>
                  <option value="DISPUTED">Có mâu thuẫn</option>
                </select>
              </div>
              <TextField
                fieldPath="profile.ticketEvidence"
                label="Nguồn / bằng chứng giá vé"
                value={profile.ticketEvidence}
                multiline
                onChange={(v) => patch({ ticketEvidence: v })}
              />
              <TextField
                fieldPath="profile.bestVisitTime"
                label="Thời điểm tham quan phù hợp"
                value={profile.bestVisitTime}
                multiline
                onChange={(v) => patch({ bestVisitTime: v })}
              />
              <TextField
                fieldPath="profile.visitNotes"
                label="Lưu ý tham quan"
                max={4000}
                value={profile.visitNotes}
                multiline
                onChange={(v) => patch({ visitNotes: v })}
              />
            </AdminCollapsibleSection>
          </>
        ) : hideCommunity ? null : (
          <AdminCollapsibleSection
            id={prefix + "-community"}
            icon={Users}
            title="Cộng đồng liên quan"
            description="Chọn những cộng đồng thực hành hoặc gắn với nội dung; không mặc định áp dụng cho cả vùng."
            badge="optional"
            summary={`${profile.communityIds.length} cộng đồng dân tộc`}
            hasError={Object.keys(errors).some((k) =>
              k.startsWith("profile.communityIds"),
            )}
          >
            <TaxonomyPicker
              type="COMMUNITY"
              onPendingChange={setCommunityPending}
              label="Cộng đồng dân tộc"
              ids={profile.communityIds}
              onChange={(communityIds) => patch({ communityIds })}
            />
          </AdminCollapsibleSection>
        )}
        {content}
        <MediaEditor
          sectionId={prefix + "-media"}
          value={profile.media}
          onChange={(media) => patch({ media })}
          onUpload={onUploadImage}
        />
        {destination && (
          <AdminCollapsibleSection
            id={prefix + "-culture"}
            icon={BookOpen}
            title="Văn hóa liên quan"
            description="Liên kết hồ sơ đã có; không sao chép toàn văn vào điểm đến."
            badge="optional"
            summary={`${profile.cultureIds.length} hồ sơ văn hóa liên kết`}
            hasError={Object.keys(errors).some((k) =>
              k.startsWith("profile.cultureIds"),
            )}
          >
            <TaxonomyPicker
              type="CULTURE"
              label="Hồ sơ văn hóa"
              ids={profile.cultureIds}
              onChange={(cultureIds) => patch({ cultureIds })}
            />
          </AdminCollapsibleSection>
        )}
        {relatedDestinations}
        {legacySources}
        {simpleSources ? (
          <SimpleSourceEditor
            sectionId={prefix + "-sources"}
            value={profile.sources}
            onChange={(sources) => patch({ sources })}
          />
        ) : (
          <SourceEditor
            sectionId={prefix + "-sources"}
            value={profile.sources}
            onChange={(sources) => patch({ sources })}
          />
        )}
      </div>
    </ProfileErrors.Provider>
  );
}

export function AdminImagePreview({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url || !publicHttpsUrl.safeParse(url).success || failed)
    return (
      <div className="af-media-preview-error">
        {url
          ? "Không tải được ảnh. Kiểm tra URL HTTPS hoặc quyền truy cập."
          : "Nhập URL HTTPS để xem trước ảnh."}
      </div>
    );
  return (
    <img
      className="af-media-preview"
      src={url}
      alt={alt || "Ảnh xem trước"}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
export function DestinationBasicProfile({
  profile,
  onChange,
}: {
  profile: DestinationProfile;
  onChange: (v: DestinationProfile) => void;
}) {
  return (
    <>
      <TextField
        fieldPath="profile.shortDescription"
        label="Mô tả ngắn"
        value={profile.shortDescription}
        max={1000}
        multiline
        onChange={(v) => onChange({ ...profile, shortDescription: v })}
      />
      <TextField
        fieldPath="profile.aliases"
        label="Tên gọi khác (mỗi dòng một tên)"
        value={profile.aliases.join("\n")}
        max={4000}
        multiline
        onChange={(v) =>
          onChange({
            ...profile,
            aliases: (v ?? "").split("\n").filter(Boolean),
          })
        }
      />
      <TextField
        fieldPath="profile.address"
        label="Địa chỉ"
        value={profile.address}
        max={1000}
        onChange={(v) => onChange({ ...profile, address: v })}
      />
    </>
  );
}
export function DestinationLocationProfile({
  profile,
  onChange,
}: {
  profile: DestinationProfile;
  onChange: (v: DestinationProfile) => void;
}) {
  return (
    <>
      <TextField
        fieldPath="profile.googleMapsUrl"
        label="URL Google Maps"
        value={profile.googleMapsUrl}
        onChange={(v) =>
          onChange({
            ...profile,
            googleMapsUrl: v,
            locationVerified: false,
            locationEvidence: null,
          })
        }
      />
      <TextField
        fieldPath="profile.locationEvidence"
        label="Bằng chứng xác nhận vị trí pin"
        value={profile.locationEvidence}
        multiline
        onChange={(v) => onChange({ ...profile, locationEvidence: v })}
      />
      <label>
        <input
          type="checkbox"
          checked={profile.locationVerified}
          onChange={(e) =>
            onChange({ ...profile, locationVerified: e.target.checked })
          }
        />{" "}
        Tôi đã đối chiếu tọa độ/pin với bản đồ và ghi bằng chứng
      </label>
      <p className="af-helper">
        Xác định pin đang chỉ điểm mốc hay cổng vào. Khi đổi tọa độ, phải kiểm
        tra và xác nhận lại.
      </p>
    </>
  );
}
