"use client";

import type { Ref } from "react";

type Props = { className?: string; title?: string; ref?: Ref<SVGSVGElement> };

/** The exact PNG used by the studio, installer, and drawing sheets. */
export function HearthLogo({ className, title = "Hearth", ref }: Props) {
  return (
    <svg ref={ref} className={className} viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg" role="img" aria-label={title}>
      <g data-part="mark">
        <image href="/hearth-logo.png" width="256" height="256" />
      </g>
      {/* Anchor ambient sparks to the roof peak without recreating the mark. */}
      <rect data-part="mouth" x="142.6" y="49.5" width="12" height="6" fill="none" aria-hidden="true" />
    </svg>
  );
}
