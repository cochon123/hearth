"use client";

import { gsap } from "@/lib/gsap";

type IntroOptions = { delay?: number; paused?: boolean };

/** Reveal the canonical mark as one image; reduced motion is handled by callers. */
export function logoIntro(svg: SVGSVGElement, { delay = 0, paused = false }: IntroOptions = {}) {
  const mark = svg.querySelector('[data-part="mark"]');
  const timeline = gsap.timeline({ delay, paused });
  if (mark) timeline.from(mark, { autoAlpha: 0, scale: 0.94, transformOrigin: "50% 50%", duration: 1.1, ease: "power3.out" });
  return timeline;
}
