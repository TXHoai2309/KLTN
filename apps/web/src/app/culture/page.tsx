import { redirect } from "next/navigation";

/**
 * Owner decision 2026-12-01: culture is browsed inside Khám phá ("Nội dung văn hóa"), not as its own page or menu
 * item. Old links to /culture land on that section; article pages stay at /culture/{id}.
 */
export default function CulturePage(): never {
  redirect("/explore#explore-culture-title");
}
