import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Metadata, Route } from "next";

import AccessDenied from "@/components/access-denied";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { AppError } from "@/server/http/app-error";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { applicationSettings, qaSettings } from "@/modules/runtime-config/runtime-config-service";
import { isConfiguredQaRuntimeEnabled } from "@/modules/ai/qa-runtime-gate";
import TripRequirementForm from "./trip-requirement-form";

export const metadata: Metadata = {
  title: "Tạo chuyến đi | Hà Giang Travel Assistant",
};

export default async function NewTripPage() {
  const actor = await requireActor(await headers(), authorizationDependencies, "traveler")
    .catch((error: unknown) => {
      if (error instanceof AppError && error.status === 401) {
        redirect(buildAuthLoginHref("/trips/new") as Route);
      }
      if (error instanceof AppError && error.status === 403) return null;
      throw error;
    });

  if (!actor) return <AccessDenied />;
  const chatEnabled = await applicationSettings().then(settings => settings.chatEnabled, () => false);
  // The form hands over to the chat only when `/assistant` can actually serve it (its QA gate and chat setting).
  const assistantPlanning = chatEnabled && await qaSettings().then(isConfiguredQaRuntimeEnabled, () => false);
  return (
    <>
      {chatEnabled && (
        <p style={{ textAlign: "center", margin: "12px 0" }}>
          <a href="/assistant">Thử lập hành trình bằng trò chuyện</a>
        </p>
      )}
      <TripRequirementForm userId={actor.id} assistantPlanning={assistantPlanning} />
    </>
  );
}

