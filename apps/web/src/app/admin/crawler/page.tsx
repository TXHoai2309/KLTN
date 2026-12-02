import AccessDenied from "@/components/access-denied";
import { crawlerPageAccess } from "./page-access";
import CrawlerAdminClient from "./crawler-admin-client";

export default async function AdminCrawlerPage() {
  if (!(await crawlerPageAccess("/admin/crawler"))) {
    return <AccessDenied />;
  }
  return <CrawlerAdminClient />;
}
