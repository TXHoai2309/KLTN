# UI-SITE-01: Font, header và bỏ dải lộ trình

Status: DONE (2026-11-30). Chưa commit.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 3, S1.

## Phạm vi

- Font mặc định của toàn site là Be Vietnam Pro (`--font-sans`), thay Inter đang không tải.
- Chữ menu header đạt tương phản tối thiểu 4,5:1.
- `scroll-padding-top` toàn site bằng chiều cao header, để link nhảy tới mục không bị che.
- Bỏ dải lộ trình ở `/trips/suggested/[slug]`.

## Tiêu chí chấp nhận

- Công cụ đo không còn báo font dự phòng và tương phản ở header.
- Các trang chính (trang chủ, khám phá, chuyến đi, trợ lý) không vỡ bố cục sau khi đổi font; chụp so sánh trước/sau.
- typecheck, test liên quan, `git diff --check` đạt.

## Kết quả

- `packages/ui/src/styles/globals.css`: `--font-sans` là `var(--font-be-vietnam)` (font do `next/font` tải trong `app/layout.tsx`), dự phòng `system-ui`. Bỏ "Inter Variable" vốn không được tải.
- `components/header.css`: chữ menu dùng `--tv-ink-2` thay `--muted-foreground`; nền header ở đầu trang đục 92% (trước 45%) để chữ không phụ thuộc nội dung phía sau; `html { scroll-padding-top }` bằng chiều cao header + 8px (65px máy tính, 58px điện thoại).
- `/trips/suggested/[slug]`: bỏ dải lộ trình (`sg-route`) và CSS của nó; giữ `sg-route-missing` của timeline.
- Kiểm tra: đo bằng Edge headless qua DevTools trên `localhost:3010` (trang chủ, `/destinations`, `/trips?tab=suggested`, `/assistant`, trang chi tiết; 1440px và 390px). Trước: body dùng "Inter Variable" chưa tải (font dự phòng). Sau: body là Be Vietnam Pro, đã tải; tương phản chữ menu trên nền header 5,70:1 (mục đang chọn 7,71:1); `scroll-padding-top` 73px / 66px; không tràn ngang. Ảnh trước/sau trang chủ không đổi bố cục.
- `tsc --noEmit` (`apps/web`, `packages/ui`) sạch; `header.vitest.test.ts` và `suggested-trips.vitest.test.ts`: 18 test đạt; `git diff --check` sạch.
- Chưa thử: chế độ tối chỉ kiểm bằng token (chữ `#a3b0a9` trên nền tối), chưa chụp.
