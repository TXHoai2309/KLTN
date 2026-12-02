import "server-only";
import { db } from "../../services";
import { ENV } from "../../env.server";
import { authorizationDependencies } from "../../server/authorization/server";
import { retrievePlannerCandidates, recheckPlannerCandidates } from "../trip-planner/planner-candidates";
import { createRuntimeRouting } from "../map/runtime-routing";
import { routingRegistry } from "../destination/destination-routing-registry";
import { saveTrip, previewTripValidation } from "../trip-save/trip-save-service";
import { createTripSaveDependencies } from "../trip-save/trip-save-server";
import { createPlanningRepository } from "./planning-repository";
import { analyzePlanningText, generateAiSelection } from "./planning-ai";
import type { PlanningDependencies } from "./planning-service";
import { composePlanningReply } from "./planning-reply";
import { createAssistantV2HttpService } from "../assistant-agent-v2/http-service";
import { createProposalWeatherEvaluator } from "../assistant-agent-v2/proposal-weather-advisories";
import { createSessionHeadStore } from "../assistant-agent-v2/session-head-store";
import { aiQuotaRuntimeGuard } from "../ai-quota/ai-quota-runtime";

export const planningDependencies = {
  authorization: authorizationDependencies,
  forActor(userId: string, headers: Headers): PlanningDependencies {
    const registry = routingRegistry(ENV.DATABASE_URL);
    const routing = createRuntimeRouting();
    const saveDependencies = { ...createTripSaveDependencies(routing), interdayDepartureMinute: 480 };
    return {
      repository: createPlanningRepository(db, authorizationDependencies, headers, userId),
      candidates: () => retrievePlannerCandidates(db, undefined, registry.excludedIds),
      recheck: selected => recheckPlannerCandidates(db, selected, registry.excludedIds),
      routes: routing.routes,
      analyze: analyzePlanningText, generate: generateAiSelection, compose: composePlanningReply,
      save: (input, key) => saveTrip(headers, input, key, saveDependencies, new Date()),
      validateForSave: input => previewTripValidation(headers, input.proposal, saveDependencies, new Date()),
      now: () => new Date(),
    };
  },
};

// Worker-independent encrypted state with shared owner/version/CAS metadata.
export const assistantPlanningHttpDependencies = {
  ...planningDependencies,
  quota: aiQuotaRuntimeGuard(),
  v2: createAssistantV2HttpService({
    ...planningDependencies,
    heads: createSessionHeadStore(db),
    secret: () => ENV.BETTER_AUTH_SECRET,
    weatherForProposal: createProposalWeatherEvaluator({ database: db }),
  }),
};
