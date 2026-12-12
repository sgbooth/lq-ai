/**
 * The chat UI's message shape. Pure types, shared by `lib/documentChat.ts`
 * (which builds messages) and `features/chat/` (which renders them).
 */
import type { DocumentChatCitation } from "@/lib/documentChat";

export type ProvenanceKind =
  "skill" | "tier" | "provider" | "kb" | "audit" | "enhanced" | "caselaw";

export type ChatMessagePill = {
  kind: ProvenanceKind;
  summary: string;
  tierMismatch?: boolean;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** e.g. "Tier 4" — rendered as a slate TrustPill, same as TierBadge.svelte. */
  tierLabel?: string;
  /** e.g. "Fiduciary-grade" — rendered as a sage TrustPill, same as the
   *  citation-ledger gate badge (web/src/lib/lq-ai/citations/ledger-state.ts). */
  gateLabel?: string;
  pills?: ChatMessagePill[];
  captureable?: boolean;
  /** Document-chat only (`toDocumentChatMessage`) — undefined for
   *  persisted-chat messages, which have no in-doc citations to link. */
  citations?: DocumentChatCitation[];
};
