import AccessDenied from "@/components/access-denied";
import { culturePageAccess } from "../../culture/page-access";
import { destinationOptions } from "../destination-options";
import ReferenceEditor from "../reference-editor";
import "@/components/admin/admin-form-shell.css";
import "../reference-admin.css";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!await culturePageAccess("/admin/reference-itineraries/new")) return <AccessDenied />;
  return <ReferenceEditor initial={null} destinations={await destinationOptions()} />;
}
