import { IdCard } from "lucide-react";

/**
 * Reference itineraries spec Q11: static travel note shown on trips and reference itineraries.
 * Border-area permit: Nghị định 34/2014/NĐ-CP (Quy chế khu vực biên giới đất liền); lodging registration: Luật Cư trú 2020.
 */
export function TravelSafetyNote({ className }: { className?: string }) {
  return (
    <aside className={`travel-safety-note${className ? ` ${className}` : ""}`} aria-label="Lưu ý giấy tờ khi đi vùng biên">
      <IdCard size={16} aria-hidden="true" />
      <p>
        Mang theo CCCD hoặc hộ chiếu để làm thủ tục lưu trú. Nhiều điểm ở Hà Giang nằm trong khu vực biên giới: khách nước
        ngoài cần giấy phép của công an tỉnh trước khi vào. Không nên đổ đèo khi trời tối hoặc sương mù dày.
      </p>
    </aside>
  );
}
