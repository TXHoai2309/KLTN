import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CHECK_KEYS } from "@/modules/trip-planner/planner-contract";
import { tripRequirementInputSchema } from "@/modules/trip-requirement/trip-requirement-contract";
import { resolveTravelDaysContext } from "@/modules/tripsage-chat/tripsage-access-leg";
import { pruneChosenLodgings, sameChosenLodgingMap, type ChosenLodgingMap } from "@/modules/tripsage-chat/tripsage-timeline";
import { isProposalOutdated, readConversationState } from "./tripsage-conversation-state";
import { parseItineraryPart } from "./tripsage-itinerary-view";

// Execute the actual derived-state block with React's memo dependency semantics.
// No DOM renderer is installed in this Node suite.
const source = readFileSync(new URL("./tripsage-chat-client.tsx", import.meta.url), "utf8");
const block = source.slice(source.indexOf("  const state = useMemo"), source.indexOf("  function handleToggleChosenLodging"));
const run = new Function(
  "messages", "activeConversationId", "lodgingChoice", "useMemo", "useEffect", "useRef",
  "readConversationState", "parseItineraryPart", "pruneChosenLodgings", "sameChosenLodgingMap", "EMPTY_CHOSEN_LODGINGS",
  "resolveTravelDaysContext", "isProposalOutdated",
  ts.transpile(`${block}
return { chosenLodgings, lodgingProposalKey, lodgingConversationKey };`),
);

type LodgingChoice = { conversationKey: string; proposalKey: string; map: ChosenLodgingMap };
type Rendered = { chosenLodgings: ChosenLodgingMap; lodgingProposalKey: string | null; lodgingConversationKey: string };

function restoredMessages(proposalId = "saved-plan") {
  const proposal = {
    proposalId, phase: "PRELIMINARY_PROPOSAL", status: "PROPOSAL_READY",
    requirement: tripRequirementInputSchema.parse({ startDate: null, durationDays: 2, transport: "MOTORCYCLE", interests: ["NATURE"] }),
    timezone: "Asia/Ho_Chi_Minh",
    days: [1, 2].map(day => ({ day, date: null, stops: [], distanceMeters: 0, travelSeconds: 0 })),
    checks: CHECK_KEYS.map(key => ({ key, status: "PASS", issues: [] })),
    warnings: [], reasonCodes: [], eligibleForFinalConfirmation: false,
  };
  expect(parseItineraryPart(proposal)).not.toBeNull();
  return [{ id: proposalId, role: "assistant", parts: [
    { type: "data-itinerary", data: proposal },
    { type: "data-chosen-lodgings", data: { chosenLodgings: [{ nightIndex: 1, placeId: "stay-1", name: "Saved stay" }] } },
  ] }];
}

function harness() {
  const memos: { deps: unknown[]; value: unknown }[] = [];
  const refs: { current: unknown }[] = [];
  const empty: ChosenLodgingMap = {};
  let effects = 0;
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  return {
    effects: () => effects,
    render(messages: unknown[], id: string | null, lodgingChoice: LodgingChoice | null = null): Rendered {
      let memoIndex = 0;
      let refIndex = 0;
      return run(messages, id, lodgingChoice, (compute: () => unknown, deps: unknown[]) => {
        const i = memoIndex++;
        if (!memos[i] || !same(memos[i].deps, deps)) memos[i] = { deps, value: compute() };
        return memos[i].value;
      }, () => {
        effects++;
      }, (initial: unknown) => {
        const i = refIndex++;
        refs[i] ??= { current: initial };
        return refs[i];
      }, readConversationState, parseItineraryPart, pruneChosenLodgings, sameChosenLodgingMap, empty, resolveTravelDaysContext, isProposalOutdated) as Rendered;
    },
  };
}

describe("saved itinerary restoration render regression", () => {
  it("derives restored lodging choices during render, with no effect left to cascade updates", () => {
    const chat = harness();
    expect(chat.render(restoredMessages(), "conversation-1").chosenLodgings).toEqual({ 1: { placeId: "stay-1", name: "Saved stay" } });
    chat.render(restoredMessages(), "conversation-1");
    expect(chat.render(restoredMessages("other-plan"), "conversation-2").chosenLodgings).toEqual({ 1: { placeId: "stay-1", name: "Saved stay" } });
    expect(chat.render([], null).chosenLodgings).toEqual({});
    expect(chat.effects(), "chosen lodgings must not be synced by an effect").toBe(0);
  });

  it("keeps the same map object when a streamed chunk rebuilds identical messages", () => {
    const chat = harness();
    const first = chat.render(restoredMessages(), "conversation-1").chosenLodgings;
    const second = chat.render(restoredMessages(), "conversation-1").chosenLodgings;
    expect(second).toBe(first);
  });

  it("prefers the traveler's pick for this proposal and carries picks only within the same conversation", () => {
    const chat = harness();
    const { lodgingProposalKey, lodgingConversationKey } = chat.render(restoredMessages(), "conversation-1");
    const picked: LodgingChoice = {
      conversationKey: lodgingConversationKey,
      proposalKey: lodgingProposalKey!,
      map: { 1: { placeId: "stay-2", name: "Picked stay" } },
    };
    expect(chat.render(restoredMessages(), "conversation-1", picked).chosenLodgings).toEqual(picked.map);
    const replanned = [{ id: "next", role: "assistant", parts: restoredMessages("next-plan")[0]!.parts.slice(0, 1) }];
    expect(chat.render(replanned, "conversation-1", picked).chosenLodgings).toEqual(picked.map);
    expect(chat.render(replanned, "conversation-2", picked).chosenLodgings).toEqual({});
  });

  it("derives nothing for ordinary Q&A without an itinerary", () => {
    expect(harness().render([{ id: "answer", role: "assistant", parts: [{ type: "text", text: "Hello" }] }], "qa-conversation").chosenLodgings).toEqual({});
  });
});
