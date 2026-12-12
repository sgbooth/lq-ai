/**
 * TrustPill — small ambient-trust indicator, ported from the web app's
 * TrustPill.svelte (web/src/lib/lq-ai/components/TrustPill.svelte) so the
 * add-in's chat surface uses the same tone contract: variant picks a
 * default tone (secure/provider/audit → sage, tier → slate, warn → amber,
 * error → red); `tone` overrides it. `display="dot"` renders a bare dot
 * for the personalization-toggle-collapsed state.
 *
 * The tone names are kept for compatibility; under ADR 0045 they render as:
 * sage → a neutral outline; slate → a neutral outline with a governance (orange)
 * mark (its icon in orange, or a dot); amber → a neutral outline with the warning
 * icon; governance → orange text with the warning icon (a tier mismatch); red →
 * danger. Colour means governance or error, nothing else.
 */
import React from "react";
import { Badge, Box } from "@mantine/core";
import { Icon } from "@/components/Icon";

export type TrustVariant = "secure" | "tier" | "provider" | "audit" | "warn" | "error";
export type TrustTone = "sage" | "slate" | "amber" | "governance" | "red" | "neutral";
export type TrustDisplay = "label" | "dot";

const VARIANT_DEFAULT_TONE: Record<TrustVariant, TrustTone> = {
  secure: "sage",
  tier: "slate",
  provider: "sage",
  audit: "sage",
  warn: "amber",
  error: "red",
};

export function toneFor(variant: TrustVariant, override: TrustTone | undefined): TrustTone {
  return override ?? VARIANT_DEFAULT_TONE[variant] ?? "neutral";
}

const GOVERNANCE = "var(--mantine-color-governance-6)";

const GovernanceDot: React.FC = () => (
  <Box
    aria-hidden
    w={7}
    h={7}
    style={{ borderRadius: "50%", background: GOVERNANCE, flex: "none" }}
  />
);

function leftSectionFor(tone: TrustTone, display: TrustDisplay, icon?: React.ReactNode) {
  if (display === "dot") return undefined;
  if (tone === "amber") return <Icon.Warning size={12} aria-hidden />;
  if (tone === "governance") return <Icon.Warning size={12} color={GOVERNANCE} aria-hidden />;
  if (tone === "slate") {
    return icon ? (
      <Box component="span" c={GOVERNANCE} display="inline-flex" aria-hidden>
        {icon}
      </Box>
    ) : (
      <GovernanceDot />
    );
  }
  return icon;
}

type TrustPillProps = {
  variant: TrustVariant;
  label: string;
  tone?: TrustTone;
  display?: TrustDisplay;
  /** A leading icon for neutral pills (provenance kinds). */
  icon?: React.ReactNode;
  onClick?: () => void;
};

export const TrustPill: React.FC<TrustPillProps> = ({
  variant,
  label,
  tone,
  display = "label",
  icon,
  onClick,
}) => {
  const resolvedTone = toneFor(variant, tone);
  const danger = resolvedTone === "red";
  const governance = resolvedTone === "slate" || resolvedTone === "governance";
  const dotColor = governance ? GOVERNANCE : danger ? "var(--mantine-color-red-6)" : undefined;
  const textColor =
    display === "dot" ? dotColor : resolvedTone === "governance" ? GOVERNANCE : undefined;
  return (
    <Badge
      variant={danger ? "light" : "default"}
      color={danger ? "red" : undefined}
      size={display === "dot" ? "xs" : "sm"}
      fw={500}
      aria-label={label}
      onClick={onClick}
      leftSection={leftSectionFor(resolvedTone, display, icon)}
      style={{
        cursor: onClick ? "pointer" : "default",
        textTransform: "none",
        color: textColor,
      }}
    >
      {display === "dot" ? "●" : label}
    </Badge>
  );
};
