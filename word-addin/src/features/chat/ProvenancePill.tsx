/**
 * ProvenancePill — pill attached to AI messages, ported from the web app's
 * ProvenancePill.svelte (web/src/lib/lq-ai/components/ProvenancePill.svelte).
 * See docs/superpowers/specs/2026-05-10-m1-frontend-design.md §5.2.
 */
import React from "react";
import { TrustPill } from "@/features/chat/TrustPill";
import { Icon } from "@/components/Icon";

import type { ProvenanceKind } from "@/lib/chatMessage";

export type { ProvenanceKind };

// ADR 0045 §5: Tabler line icons, no emoji (matches ProvenancePill.svelte).
const KIND_ICON: Record<ProvenanceKind, typeof Icon.ToolCall> = {
  skill: Icon.ToolCall,
  tier: Icon.Lock,
  provider: Icon.Model,
  kb: Icon.KnowledgeBase,
  audit: Icon.Audit,
  enhanced: Icon.Sparkles,
  caselaw: Icon.LegalSource,
};

const KIND_DESCRIPTION: Record<ProvenanceKind, string> = {
  skill:
    "Skill — this answer was shaped by a reusable structured prompt. Click to read the skill source.",
  tier: "Inference tier — where this answer was processed (Tier 1 = local, Tier 5 = consumer). Click for details.",
  provider: "AI provider — which model produced this answer. Click for details.",
  kb: "Knowledge base — documents the AI could search and cite from for this answer. Click to view.",
  audit: "Audit log — this action was recorded for compliance and review. Click to view the entry.",
  enhanced:
    "Enhanced Prompt — the AI rewrote your short prompt into a structured legal prompt before answering. Click to compare.",
  caselaw:
    "Case law — this answer drew on external legal sources (e.g. CourtListener). Click to view sources consulted.",
};

export type ProvenanceTone = "sage" | "slate" | "governance";

// A tier mismatch is a governance signal, drawn at least as loudly as a matching
// tier (ADR 0045, ProvenancePill.svelte).
export function toneFor(kind: ProvenanceKind, tierMismatch: boolean): ProvenanceTone {
  if (kind === "tier") return tierMismatch ? "governance" : "slate";
  if (kind === "caselaw") return "slate";
  return "sage";
}

type ProvenancePillProps = {
  kind: ProvenanceKind;
  summary: string;
  tierMismatch?: boolean;
  onTap?: () => void;
};

export const ProvenancePill: React.FC<ProvenancePillProps> = ({
  kind,
  summary,
  tierMismatch = false,
  onTap,
}) => {
  const tone = toneFor(kind, tierMismatch);
  const KindIcon = KIND_ICON[kind];
  return (
    <span title={KIND_DESCRIPTION[kind]}>
      <TrustPill
        variant="audit"
        tone={tone}
        label={summary}
        icon={<KindIcon size={12} />}
        onClick={onTap}
      />
    </span>
  );
};
