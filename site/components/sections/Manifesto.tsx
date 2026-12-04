"use client";

import { useRef } from "react";
import { gsap, MOTION_OK, useGSAP } from "@/lib/gsap";

const LINES: { text: string; hot?: boolean }[] = [
  { text: "If an architect can look at your house and explain why it" },
  { text: "isn’t ready to build,", hot: true },
  { text: "we have failed. So Hearth checks what the professionals check — while you simply describe the home you want." },
];

export function Manifesto() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      gsap.matchMedia().add(MOTION_OK, () => {
        const words = gsap.utils.toArray<HTMLElement>(".mf-word");
        gsap.set(words, { opacity: 0.12 });
        gsap
          .timeline({
            scrollTrigger: { trigger: root.current, start: "top top", end: "bottom bottom", scrub: 0.5 },
          })
          .to(words, { opacity: 1, stagger: 0.12, ease: "none", duration: 0.5 })
          .from(".mf-sign", { opacity: 0, y: 20, duration: 1.5 }, ">-0.5");
      });
    },
    { scope: root },
  );

  let i = 0;
  return (
    <section ref={root} data-nav="dark" className="relative h-[240vh] bg-ink motion-reduce:h-[100svh]" aria-label="Our promise">
      <div className="grain sticky top-0 flex h-[100svh] items-center overflow-hidden">
        <div className="pointer-events-none absolute -top-40 -right-40 h-[60vmax] w-[60vmax] rounded-full bg-[radial-gradient(circle,rgba(255,138,61,0.12),transparent_60%)]" />
        <div className="relative mx-auto w-full max-w-6xl px-6 sm:px-10">
          <p className="font-mono text-[11px] tracking-[0.3em] text-ember-2/70 uppercase">02 · The Hearth standard</p>
          <p className="mt-6 font-serif text-[clamp(2rem,5.2vw,4.9rem)] leading-[1.02] tracking-[-0.01em] text-paper">
            {LINES.map((line) =>
              line.text.split(" ").map((w) => (
                <span
                  key={`${w}-${i++}`}
                  className={`mf-word inline-block pr-[0.24em] ${line.hot ? "bg-gradient-to-r from-ember-2 to-ember bg-clip-text italic text-transparent" : ""}`}
                >
                  {w}
                </span>
              )),
            )}
          </p>
          <div className="mf-sign mt-10 flex items-center gap-4 text-paper/50">
            <span className="h-px w-12 bg-ember/60" />
            <span className="text-sm">Anyone should be able to build what they have in mind.</span>
          </div>
        </div>
      </div>
    </section>
  );
}
