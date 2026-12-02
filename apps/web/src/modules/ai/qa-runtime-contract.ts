import type { QaCompletedTurn, QaKnowledgeMode, QaPublicCitation } from "./qa-contract";
import type { QaResolvedContext } from "./qa-destination-context";
import type { QaSourceReview, QaSourceDecision } from "./qa-source-sufficiency";
import type { QaQuestionPlan } from "./qa-question-plan";

// Server-internal only. Never serialize this registry to the browser.
export type QaEvidence = {
  citationId: string;
  documentId: string;
  generationId: string;
  contentVersionId: string;
  chunkId: string;
  chunkHash: string;
  text: string;
  tokenCount: number;
  score: number;
  citation: QaPublicCitation;
  originalSources?: readonly { title: string; url: string }[];
  sourceBundle?: { id: string; hash: string };
  /** Server projection proof, populated only after generation/grounding. */
  projectedCitations?: readonly QaPublicCitation[];
};
export type QaHistoryTurn = { question: string; response: QaCompletedTurn };
export type QaGenerationInput = {
  question: string;
  history: readonly QaHistoryTurn[];
  evidence: readonly QaEvidence[];
  context: QaResolvedContext;
  knowledgeMode?: QaKnowledgeMode;
  signal?: AbortSignal;
  sourceSufficiency?: QaSourceDecision;
  sourceReview?: QaSourceReview;
  questionPlan?: QaQuestionPlan;
  /** Interpretation shared by retrieval and composition; never source evidence. */
  questionUnderstanding?: QaQuestionUnderstanding;
};
export type QaAnswer = (
  | Pick<Extract<QaCompletedTurn, { status: "CONVERSATIONAL" }>, "status" | "answerParts" | "citations" | "message">
  | Pick<Extract<QaCompletedTurn, { status: "ANSWERED" }>, "status" | "answerParts" | "citations" | "unansweredAspects" | "presentation" | "answerMode">
  | Pick<Extract<QaCompletedTurn, { status: "PARTIAL" }>, "status" | "answerParts" | "citations" | "unansweredAspects" | "presentation" | "answerMode">
  | Pick<Extract<QaCompletedTurn, { status: "INSUFFICIENT_SOURCE" }>, "status" | "answerParts" | "citations" | "message" | "reason">
  | Pick<Extract<QaCompletedTurn, { status: "CLARIFICATION_REQUIRED" }>, "status" | "answerParts" | "citations" | "clarificationQuestion" | "choices">
  | Pick<Extract<QaCompletedTurn, { status: "WEATHER" }>, "status" | "answerParts" | "citations" | "destinationId" | "date" | "representative" | "leadIn">
) & { knowledgeMode?: QaKnowledgeMode };
import type { QaQuestionUnderstanding } from "./qa-question-understanding";

export interface QaRetriever {
  retrieve(question: string, history: readonly QaHistoryTurn[], signal?: AbortSignal, context?: QaResolvedContext, understanding?: QaQuestionUnderstanding): Promise<QaEvidence[]>;
  recheck(evidence: readonly QaEvidence[]): Promise<boolean>;
}
export interface QaGenerator { generate(input: QaGenerationInput): Promise<QaAnswer> }
export type QaPrincipal = { kind: "GUEST" | "USER"; id: string; role?: "GUEST" | "TRAVELER" | "ADMIN"; networkId?: string };
