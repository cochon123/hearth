"use client"

import * as React from "react"
import { cn } from "@/lib/cn"
import { Dialog as DialogPrimitive } from "radix-ui"

import { cva, type VariantProps } from "class-variance-authority"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

const DIALOG_OVERLAY =
  "fixed inset-0 isolate z-50 bg-black/10 duration-(--duration-quick) ease-out supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"

/** A sheet's scrim. Same as a dialog's, without the isolation the centred dialog needs. */
const SHEET_OVERLAY =
  "fixed inset-0 z-50 bg-black/10 duration-(--duration-quick) ease-out supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"

const SHEET_CONTENT =
  "fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg ease-[var(--ease-smooth-out)] data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-10 data-[side=left]:data-open:slide-in-from-left-10 data-[side=right]:data-open:slide-in-from-right-10 data-[side=top]:data-open:slide-in-from-top-10 data-open:duration-(--duration-slow) data-closed:animate-out data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-10 data-[side=left]:data-closed:slide-out-to-left-10 data-[side=right]:data-closed:slide-out-to-right-10 data-[side=top]:data-closed:slide-out-to-top-10 data-closed:duration-(--duration-medium)"

function DialogOverlay({
  className,
  sheet = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & { sheet?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      data-slot={sheet ? "sheet-overlay" : "dialog-overlay"}
      className={cn(sheet ? SHEET_OVERLAY : DIALOG_OVERLAY, className)}
      {...props}
    />
  )
}

/** The widths a dialog comes in. On a phone every one of them fills the screen less a margin. */
const dialogSizes = cva("", {
  variants: {
    size: {
      sm: "sm:max-w-dialog-sm",
      md: "sm:max-w-dialog-md",
      lg: "sm:max-w-dialog-lg",
      xl: "sm:max-w-dialog-xl",
      /** No width of its own: the content sets one (a picture shown as large as the window allows). */
      free: "sm:max-w-none",
    },
  },
  defaultVariants: { size: "sm" },
})

function DialogContent({
  className,
  children,
  showCloseButton = true,
  overlayClassName,
  size,
  side,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> &
  VariantProps<typeof dialogSizes> & {
    showCloseButton?: boolean
    overlayClassName?: string
    /** Set to draw this dialog as a sheet from that edge. The centred dialog leaves it unset. */
    side?: "top" | "right" | "bottom" | "left"
  }) {
  const sheet = side !== undefined
  return (
    <DialogPrimitive.Portal data-slot={sheet ? "sheet-portal" : "dialog-portal"}>
      <DialogOverlay sheet={sheet} className={overlayClassName} />
      <DialogPrimitive.Content
        data-slot={sheet ? "sheet-content" : "dialog-content"}
        data-side={sheet ? side : undefined}
        className={cn(
          sheet
            ? SHEET_CONTENT
            : "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 ease-[var(--ease-smooth-out)] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-open:duration-(--duration-fast) data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-(--duration-quick)",
          sheet ? null : dialogSizes({ size }),
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot={sheet ? "sheet-close" : "dialog-close"} asChild>
            <Button
              variant={sheet ? "ghost" : "quiet"}
              className={sheet ? "absolute top-3 right-3" : "absolute top-2 right-2"}
              size="icon-sm"
              label="Close"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
}
