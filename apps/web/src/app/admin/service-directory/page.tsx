import AccessDenied from "@/components/access-denied";
import { destinationPageAccess } from "../destinations/page-access";
import ServiceDirectoryAdmin from "./service-directory-admin";
import "../destinations/destinations.css";
import "@/components/admin/admin-form-shell.css";

export default async function Page() {
  if (!await destinationPageAccess("/admin/service-directory")) return <AccessDenied />;
  return <ServiceDirectoryAdmin />;
}
