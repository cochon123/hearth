import * as React from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/cn"

/**
 * One choice among a few, as a card: a title, a line saying what it means, and a
 * lit edge when it is the one picked. Onboarding and the new-house dialog both use it.
 *
 * With `media`, the card leads with a small picture of what the choice gives you
 * and marks the picked one with a check; the picture sits beside the words on a
 * phone and above them on a wider window.
 */
function ChoiceCard({
  selected,
  title,
  body,
  icon,
  media,
  className,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "title" | "variant" | "size"> & {
  selected: boolean
  title: string
  body: string
  icon?: React.ReactNode
  media?: React.ReactNode
}) {
  // A radio says it is picked with aria-checked; only a lone toggle is "pressed".
  const pressed = props.role === "radio" ? undefined : selected
  if (media) {
    return (
      <Button
        type="button"
        variant="outline"
        size="auto"
        aria-pressed={pressed}
        data-slot="choice-card"
        data-selected={selected || undefined}
        className={cn(
          "group/choice relative w-full flex-row items-stretch justify-start gap-0 rounded-2xl bg-card p-1.5 text-left font-normal whitespace-normal sm:flex-col",
          "transition-[border-color,box-shadow,background-color,transform] duration-(--duration-fast) ease-(--ease-smooth-out) active:not-aria-[haspopup]:translate-y-0 active:not-aria-[haspopup]:scale-[0.99]",
          // The keyboard focus is a ring set apart from the card, so it never hides which one is picked.
          "focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-solid focus-visible:outline-ring",
          selected
            ? "border-foreground/85 ring-1 ring-foreground/85 hover:bg-card focus-visible:border-foreground/85 focus-visible:ring-1 focus-visible:ring-foreground/85 dark:border-foreground/80 dark:bg-card dark:ring-foreground/80 dark:hover:bg-card dark:focus-visible:ring-foreground/80"
            : "hover:border-foreground/25 hover:bg-card focus-visible:border-foreground/25 focus-visible:ring-0 dark:bg-card dark:hover:border-foreground/30 dark:hover:bg-card",
          className
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative block aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-xl bg-muted/70 text-foreground transition-colors duration-(--duration-fast) ease-(--ease-smooth-out) sm:aspect-[16/9] sm:w-full dark:bg-muted/45",
            selected ? "bg-muted dark:bg-muted/70" : "group-hover/choice:bg-muted"
          )}
        >
          {media}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-2 sm:px-2.5 sm:pt-3 sm:pb-2">
          <span className="flex items-center gap-1.5 pr-6 text-sm font-medium sm:pr-0">
            {icon}
            {title}
          </span>
          <span className="text-xs leading-relaxed text-muted-foreground">{body}</span>
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-3 right-3 grid size-5 place-items-center rounded-full border transition-[background-color,border-color,opacity,transform] duration-(--duration-fast) ease-(--ease-smooth-out)",
            selected
              ? "scale-100 border-foreground bg-foreground text-background"
              : "scale-90 border-foreground/20 bg-background/80 text-transparent"
          )}
        >
          <Check className="size-3" strokeWidth={3} />
        </span>
      </Button>
    )
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="auto"
      aria-pressed={pressed}
      data-slot="choice-card"
      className={cn(
        "w-full flex-col items-start justify-start gap-1 rounded-xl px-4 py-3 text-left font-normal",
        selected
          ? "border-primary bg-primary/8 ring-2 ring-primary/30 hover:bg-primary/8"
          : "bg-card hover:border-primary/30 hover:bg-card",
        className
      )}
      {...props}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {icon}
        {title}
      </span>
      <span className="text-xs leading-relaxed text-muted-foreground">{body}</span>
    </Button>
  )
}

type ChoiceOption<T extends string> = {
  value: T
  title: string
  body: string
  icon?: React.ReactNode
  media?: React.ReactNode
}

/**
 * A few choice cards that act as one radio group: Tab lands on the picked one,
 * the arrow keys (and Home/End) move and pick, Space picks, and Enter picks and
 * then calls `onCommit` with that card's value (the parent's state may not
 * have caught up yet), so "pick and go on" works from the keyboard alone.
 */
function ChoiceGroup<T extends string>({
  value,
  options,
  onValueChange,
  onCommit,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "onChange" | "role"> & {
  value: T
  options: readonly ChoiceOption<T>[]
  onValueChange: (value: T) => void
  onCommit?: (value: T) => void
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([])
  const current = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  )

  const move = (to: number) => {
    const next = (to + options.length) % options.length
    onValueChange(options[next]!.value)
    refs.current[next]?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault()
        move(index + 1)
        break
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault()
        move(index - 1)
        break
      case "Home":
        event.preventDefault()
        move(0)
        break
      case "End":
        event.preventDefault()
        move(options.length - 1)
        break
      case "Enter":
        if (!onCommit) break
        event.preventDefault()
        onValueChange(options[index]!.value)
        onCommit(options[index]!.value)
        break
    }
  }

  return (
    <div role="radiogroup" data-slot="choice-group" className={cn("grid gap-3", className)} {...props}>
      {options.map((option, index) => (
        <ChoiceCard
          key={option.value}
          ref={(node) => {
            refs.current[index] = node
          }}
          role="radio"
          aria-checked={index === current}
          tabIndex={index === current ? 0 : -1}
          selected={index === current}
          title={option.title}
          body={option.body}
          icon={option.icon}
          media={option.media}
          onClick={() => onValueChange(option.value)}
          onKeyDown={(event) => onKeyDown(event, index)}
        />
      ))}
    </div>
  )
}

export { ChoiceCard, ChoiceGroup }
export type { ChoiceOption }
