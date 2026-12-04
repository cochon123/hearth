"use client";

import { createElement, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useEditorStore } from "@/editor/store";
import { mentionToneFromIds, type MentionKind, type MentionTone } from "./mention-chip";
import { iconForMention, labelForMention } from "./mention-icons";

const CHIP_GEOMETRY =
  "inline-flex h-[1.5em] max-w-full items-center gap-[0.3em] rounded-[0.45em] px-[0.45em] font-medium leading-none align-middle";

const CHIP_TONE =
  "bg-[color-mix(in_oklab,var(--mention-chip-accent)_12%,transparent)] text-[color-mix(in_oklab,var(--mention-chip-accent)_32%,var(--foreground))]";

const TONE_ACCENT: Record<MentionTone, string> = {
  selection: "oklch(0.62 0.134 70)",
  element: "oklch(0.62 0.11 215)",
  room: "oklch(0.62 0.11 145)",
  level: "oklch(0.62 0.04 259)",
  electrical: "oklch(0.72 0.12 85)",
  plumbing: "oklch(0.62 0.1 237)",
  hvac: "oklch(0.68 0.08 180)",
  furnishings: "oklch(0.68 0.08 70)",
  structure: "oklch(0.58 0.04 70)",
};

const MENTION_CHIP_CLASS_NAME = `${CHIP_GEOMETRY} ${CHIP_TONE}`;
const COMPOSER_MENTION_CHIP_CLASS_NAME = `${MENTION_CHIP_CLASS_NAME} text-[0.86em] select-none`;
const CHAT_MENTION_CHIP_CLASS_NAME = `${MENTION_CHIP_CLASS_NAME} text-xs`;
const MENTION_CHIP_ICON_CLASS_NAME = "block size-[1em] shrink-0 self-center opacity-75";
const MENTION_CHIP_LABEL_CLASS_NAME = "truncate leading-tight";

export function MentionChipIcon({
  kind,
  ids = [],
  className,
}: {
  kind: MentionKind;
  ids?: readonly string[];
  className?: string;
}) {
  const element = useEditorStore((s) => (ids[0] ? s.model.elements[ids[0]!] : undefined));
  const Icon = iconForMention({ kind, ids, element });
  const props = {
    className: cn(MENTION_CHIP_ICON_CLASS_NAME, className),
    "aria-hidden": true,
    "data-mention-icon": "",
  } as ComponentProps<typeof Icon>;
  return createElement(Icon, props);
}

export function MentionChip({
  kind,
  ids = [],
  label,
  surface = "chat",
  interactive = false,
  onClick,
  onMouseEnter,
  onMouseLeave,
  trailing,
  className,
}: {
  kind: MentionKind;
  ids?: readonly string[];
  label: string;
  surface?: "chat" | "composer";
  interactive?: boolean;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  trailing?: ReactNode;
  className?: string;
}) {
  const element = useEditorStore((s) => (ids[0] ? s.model.elements[ids[0]!] : undefined));
  const tone = mentionToneFromIds(ids, kind);
  const display = labelForMention({ label, element });
  const chipClass = cn(
    surface === "composer" ? COMPOSER_MENTION_CHIP_CLASS_NAME : CHAT_MENTION_CHIP_CLASS_NAME,
    interactive &&
      "cursor-pointer transition-colors duration-(--duration-quick) ease-out hover:bg-[color-mix(in_oklab,var(--mention-chip-accent)_19%,transparent)] motion-reduce:transition-none",
    className,
  );
  const style = { "--mention-chip-accent": TONE_ACCENT[tone] } as CSSProperties;
  const Comp = interactive ? "button" : "span";
  return (
    <Comp
      type={interactive ? "button" : undefined}
      className={chipClass}
      style={style}
      contentEditable={false}
      spellCheck={false}
      data-mention-chip=""
      data-mention-kind={kind}
      aria-label={display}
      onClick={interactive ? onClick : undefined}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <MentionChipIcon kind={kind} ids={ids} />
      <span className={MENTION_CHIP_LABEL_CLASS_NAME}>{display}</span>
      {trailing}
    </Comp>
  );
}
