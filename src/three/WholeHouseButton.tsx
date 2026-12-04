"use client";

import { Scan } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { glassClass } from "@/components/ui/panel";
import { useEditorStore } from "@/editor/store";

/** Bring the whole house back into the 3D view after orbiting away from it. */
export function WholeHouseButton({ className }: { className?: string }) {
  const hasHouse = useEditorStore((s) => Object.keys(s.model.elements).length > 0);
  if (!hasHouse) return null;

  return (
    <Button
      variant="plain"
      type="button"
      onClick={() => useEditorStore.getState().requestFit()}
      title="Show the whole house"
      label="Whole house"
      className={cn(
        "pointer-events-auto absolute top-3 right-3 z-20 [[data-hearth-narrow]_&]:top-auto [[data-hearth-narrow]_&]:bottom-3 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground/80 outline-none transition-[color,transform,background-color] duration-(--duration-quick) ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 active:scale-[0.97] [&_svg]:size-3.5",
        glassClass,
        className,
      )}
      data-hearth-whole-house
    >
      <Scan />
      Whole house
    </Button>
  );
}
