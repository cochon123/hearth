import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/cn"

/**
 * The one surface. A card holds content on the page, a floating panel sits over the
 * house (zoom buttons, notices), and a quiet panel is a soft inset inside either.
 * Glass sits over the walkthrough. It does not take the card's type size.
 */
export const glassClass =
  "border border-border/60 bg-background/75 backdrop-blur-xl shadow-glass dark:bg-background/70"

/** Slightly stronger glass for things the person reads or edits. */
export const glassCardClass = `${glassClass} bg-background/82 dark:bg-background/78`

const panelVariants = cva("", {
  variants: {
    variant: {
      card: "text-sm text-card-foreground rounded-xl border border-border bg-card p-4",
      floating:
        "text-sm text-card-foreground rounded-xl border border-border/70 bg-background p-1",
      quiet: "text-sm text-card-foreground rounded-lg bg-muted/50 p-3",
      glass: glassClass,
      "glass-card": glassCardClass,
      /** No surface of its own, so a glass panel can share an element with another look. */
      bare: "",
    },
  },
  defaultVariants: { variant: "card" },
})

function Panel({
  as: Tag = "div",
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof panelVariants> & {
    as?: "div" | "aside" | "section" | "span" | "p" | "article"
  }) {
  return (
    <Tag
      data-slot="panel"
      data-variant={variant ?? "card"}
      className={cn(panelVariants({ variant }), className)}
      {...props}
    />
  )
}

/** The small heading over a panel's content. `fine` is the walkthrough caption: 11px and no extra line height. */
function PanelTitle({
  className,
  size = "micro",
  ...props
}: React.ComponentProps<"h3"> & { size?: "micro" | "fine" }) {
  return (
    <h3
      data-slot="panel-title"
      className={cn(
        "font-medium tracking-wide text-muted-foreground uppercase",
        size === "fine" ? "text-fine" : "text-micro",
        className,
      )}
      {...props}
    />
  )
}

export { Panel, PanelTitle }
