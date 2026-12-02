import { headers } from "next/headers";
import type { Metadata } from "next";
import { db } from "@/services";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";
import { listSafetyAlerts } from "@/modules/safety-alerts/safety-alert-service";
import { SafetyAlertsWorkspace } from "@/components/safety-alerts/safety-alerts-workspace";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cảnh báo đường đèo Hà Giang | Hà Giang Travel Assistant",
  description: "Theo dõi và báo cáo trực tiếp tình trạng sạt lở, sương mù, tai nạn, sửa đường trên các cung đèo Hà Giang.",
};

export default async function SafetyAlertsPage() {
  const reqHeaders = await headers();
  const [initialData, destinations] = await Promise.all([
    listSafetyAlerts(reqHeaders, { status: "ACTIVE" }, tripReadDependencies),
    db.destination.findMany({
      where: { visibility: "VISIBLE", deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, area: true, latitude: true, longitude: true },
      take: 100,
    }),
  ]);

  return <SafetyAlertsWorkspace initialData={initialData} destinations={destinations} />;
}
