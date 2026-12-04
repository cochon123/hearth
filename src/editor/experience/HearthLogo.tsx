"use client";

import { cn } from "@/lib/cn";

export function HearthLogo({
  className,
  size = 28,
  alt = "",
}: {
  className?: string;
  size?: number;
  alt?: string;
}) {
  return (
    <img
      src="/hearth-logo.png"
      alt={alt}
      width={256}
      height={256}
      className={cn("rounded-md", className)}
      style={{ width: size, height: "auto" }}
      decoding="async"
    />
  );
}
