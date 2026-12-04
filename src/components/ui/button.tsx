import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/cn"
import { useControlLabels } from "@/components/ui/control-labels"

/** Round icon button of the walkthrough. Its own look: the kit's base is not mixed in. */
const HUD =
  "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full text-foreground/75 outline-none transition-[color,background-color,transform] duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 active:scale-95 disabled:opacity-50 data-[active=true]:bg-select data-[active=true]:text-select-foreground data-[state=open]:bg-foreground/10 data-[active=true]:data-[state=open]:bg-select [&_svg]:size-4 [&_svg]:shrink-0"

/** A full line in the walkthrough's More menu. */
const HUD_ROW =
  "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-ui font-medium text-foreground/85 outline-none transition-[color,background-color] duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 disabled:opacity-50 data-[active=true]:bg-select data-[active=true]:text-select-foreground [&_svg]:size-4 [&_svg]:shrink-0"

/** One option in a row of choices. The on and off colours come with the class name. */
const CHOICE =
  "rounded-full px-3 py-1 text-xs font-medium outline-none transition-[color,background-color] duration-(--duration-quick) ease-out focus-visible:ring-2 focus-visible:ring-ring/70"

const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-(--duration-quick) ease-out outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-pressed:bg-muted data-[state=on]:bg-muted dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-input bg-transparent hover:bg-muted",
      },
      size: {
        default:
          "h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        sm: "h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const SELF = new Set(["hud", "hud-row", "choice", "toggle", "toggle-outline", "plain"])

function selfClasses(variant: string, size: string | undefined) {
  if (variant === "hud") return HUD
  if (variant === "hud-row") return HUD_ROW
  if (variant === "choice") return CHOICE
  if (variant === "plain") return ""
  return toggleVariants({
    variant: variant === "toggle-outline" ? "outline" : "default",
    size: size === "sm" ? "sm" : "default",
  })
}

/** Whether the button already has words of its own, including words only a screen reader hears. */
function hasLetter(node: React.ReactNode): boolean {
  if (node == null || typeof node === "boolean") return false
  if (typeof node === "string" || typeof node === "number") return /\p{L}/u.test(String(node))
  if (Array.isArray(node)) return node.some(hasLetter)
  if (typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: React.ReactNode } }).props
    return hasLetter(props?.children)
  }
  return false
}

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform] duration-(--duration-quick) ease-out outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px active:not-aria-[haspopup]:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        // The toolbar button: quiet until touched, and lit while it is switched on.
        quiet:
          "text-muted-foreground hover:bg-foreground/8 hover:text-foreground aria-expanded:bg-foreground/8 aria-expanded:text-foreground aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
        // The one thing to do next: send the message. Blue, like the selected tab.
        select: "bg-select text-select-foreground hover:bg-select/90 disabled:opacity-30",
        // Stop what is running.
        danger: "bg-destructive text-white hover:bg-destructive/90",
        // A tab in a segmented control: no fill of its own, the sliding pill sits behind it. Its colour changes over the pill's own time, so the word and the pill arrive together.
        tab: "rounded-full bg-transparent font-medium text-muted-foreground duration-(--duration-fast) ease-[var(--ease-smooth-out)] hover:text-foreground active:scale-100 active:translate-y-0",
        // The rounded suggestion a person can tap to say it for them.
        chip:
          "rounded-full border-border bg-background font-normal text-muted-foreground hover:bg-muted hover:text-foreground",
      },
      // Every size reaches 44px on a touchscreen, in both directions for the small ones, whatever it is on a mouse.
      size: {
        default:
          "h-8 gap-1.5 px-2.5 pointer-coarse:h-touch pointer-coarse:px-3.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs pointer-coarse:h-touch pointer-coarse:min-w-touch pointer-coarse:px-3 in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-sm pointer-coarse:h-touch pointer-coarse:px-3.5 in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        // As tall as its words need (a wrapped suggestion, a card), never under 44px on a touchscreen.
        auto: "h-auto min-h-8 gap-1.5 px-2.5 py-1.5 whitespace-normal pointer-coarse:min-h-touch pointer-coarse:px-3.5",
        lg: "h-10 gap-2 px-4 text-base pointer-coarse:h-12 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        tab: "h-6 gap-1.5 px-2.5 text-micro leading-none tracking-wide pointer-coarse:h-touch pointer-coarse:min-w-touch pointer-coarse:px-3 pointer-coarse:text-xs",
        icon: "size-8 pointer-coarse:size-touch",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] pointer-coarse:size-9 in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] pointer-coarse:size-touch in-data-[slot=button-group]:rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]> | "hud" | "hud-row" | "choice" | "toggle" | "toggle-outline" | "plain"

type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>
type IconSize = "icon" | "icon-xs" | "icon-sm"

/** The size an icon button takes when it prints its words: as tall, as wide as they need. */
const WITH_WORDS: Record<IconSize, Exclude<ButtonSize, IconSize>> = { icon: "default", "icon-sm": "sm", "icon-xs": "xs" }

/** The walkthrough's round button, when it prints its words: a pill as wide as they need. */
const HUD_WITH_WORDS = "w-auto gap-1.5 px-3 text-ui font-medium"

type ButtonProps = Omit<React.ComponentProps<"button">, "children"> &
  Omit<VariantProps<typeof buttonVariants>, "variant" | "size"> & {
    variant?: ButtonVariant
    /**
     * The button's words. An icon button names itself with this, or with aria-label.
     * While labels fold, the words stay the name and are not printed again.
     */
    label?: string
    /**
     * Shorter words to print, where labels are always printed, when the name says more than a button has room for ("Conversations" for "Toggle conversations"). Printed, they are the name too.
     */
    words?: string
    /** The icon says what it does to anyone (a cross, copy, undo, zoom, send): where labels are always printed, this button stays an icon. Its label is still its name and its tooltip. */
    familiar?: boolean
    /** Switched on. Sets aria-pressed and data-state, the way a toggle does. */
    pressed?: boolean
    children?: React.ReactNode
  } & (
    | { size?: Exclude<ButtonSize, IconSize> | null }
    /** An icon size has no words of its own to show, so it must be given them. */
    | ({ size?: ButtonSize | null } & ({ label: string } | { "aria-label": string }))
  )

function Button({
  className,
  variant = "default",
  size,
  label,
  words: shorter,
  familiar,
  pressed,
  children,
  ...props
}: ButtonProps) {
  const self = SELF.has(variant)
  const given = props["aria-label"]
  const name = label ?? (typeof given === "string" ? given : undefined)
  const named = hasLetter(children)
  const always = useControlLabels() === "always"
  const printed = shorter ?? name
  const showWords = always && typeof printed === "string" && printed.length > 0 && !named && !familiar
  const kitSize = showWords && size && size in WITH_WORDS ? WITH_WORDS[size as IconSize] : (size ?? "default")
  // Where words are always printed, the words a person reads are the name: the printed ones, or the label a button with words of its own shows. Folded, the label names the button unless an
  // aria-label or words of its own already do.
  const ariaOverride = showWords ? printed : always && named && label ? label : typeof given === "string" || named || !label ? undefined : label
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={self ? size : kitSize}
      className={
        self
          ? cn(selfClasses(variant, size ?? undefined), showWords && variant === "hud" && HUD_WITH_WORDS, className)
          : cn(buttonVariants({ variant: variant as VariantProps<typeof buttonVariants>["variant"], size: kitSize, className }))
      }
      {...props}
      // A fixed width a part gave its icon (`size-7`) gives way to the words.
      {...(showWords ? { "data-words": "", style: { ...props.style, width: "auto" } } : {})}
      {...(ariaOverride !== undefined ? { "aria-label": ariaOverride } : {})}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed, "data-state": pressed ? "on" : "off" })}
    >
      {children}
      {showWords ? <span>{printed}</span> : null}
    </button>
  )
}

export { Button }
