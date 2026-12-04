"use client";

import { useRef } from "react";
import { gsap, MOTION_OK, ScrollTrigger, useGSAP } from "@/lib/gsap";

const ROW_A = [
  "Egress window in every bedroom",
  "Daylight in every room",
  "Ceiling heights",
  "Door widths",
  "Stairs that fit",
  "Every room reachable",
  "Beam supports and spans",
  "Load paths to the ground",
  "Lintels over wide openings",
];
const ROW_B = [
  "Drain slopes",
  "A vent near every trap",
  "Hot and cold to every fixture",
  "Smoke and CO alarms",
  "Kitchen circuits",
  "Loads under 80%",
  "Wire sized to the breaker",
  "Duct sizing",
  "Heating and cooling capacity",
  "Thermostat placement",
  "A hood over the range",
];

const DOTS = ["#C98D52", "#2F7FD0", "#EAA530", "#7F98A5", "#DE8559"];

function Row({ items, className }: { items: string[]; className: string }) {
  const doubled = [...items, ...items];
  return (
    <div className={`${className} flex w-max gap-3 will-change-transform`}>
      {doubled.map((t, i) => (
        <span
          key={`${t}-${i}`}
          aria-hidden={i >= items.length}
          className="flex shrink-0 items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.03] px-5 py-3 text-[15px] whitespace-nowrap text-paper/80 sm:text-[17px]"
        >
          <span className="h-2 w-2 rounded-full" style={{ background: DOTS[i % DOTS.length] }} />
          {t}
        </span>
      ))}
    </div>
  );
}

export function RulesMarquee() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      gsap.matchMedia().add(MOTION_OK, () => {
        const a = gsap.to(".row-a", { xPercent: -50, ease: "none", duration: 60, repeat: -1 });
        const b = gsap.fromTo(".row-b", { xPercent: -50 }, { xPercent: 0, ease: "none", duration: 70, repeat: -1 });
        const skew = gsap.quickTo(".marquee-rows", "skewX", { duration: 0.6, ease: "power3" });

        // Scrolling fast makes the rows race and lean into it; scrolling up runs them backwards.
        let settle: gsap.core.Tween | null = null;
        ScrollTrigger.create({
          trigger: root.current,
          start: "top bottom",
          end: "bottom top",
          onUpdate(self) {
            const v = self.getVelocity();
            const boost = 1 + Math.min(Math.abs(v) / 250, 8);
            const dir = self.direction;
            gsap.to([a, b], { timeScale: boost * dir, duration: 0.25, overwrite: true });
            gsap.to([a, b], { timeScale: dir, duration: 1.2, delay: 0.25, ease: "power2.out" });
            skew(gsap.utils.clamp(-10, 10, v / -220));
            settle?.kill();
            settle = gsap.delayedCall(0.15, () => skew(0));
          },
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} data-nav="dark" className="relative overflow-hidden bg-ink pt-10 pb-28 sm:pb-36" aria-label="What Hearth checks">
      <div className="mx-auto mb-10 flex max-w-6xl flex-col gap-3 px-6 sm:flex-row sm:items-end sm:justify-between sm:px-10">
        <h3 className="font-serif text-3xl text-paper sm:text-4xl">What Hearth checks, so you don’t have to.</h3>
        <p className="max-w-sm text-sm text-paper/45">Rules from every trade, re-checked every time the house changes.</p>
      </div>
      <div className="marquee-rows flex flex-col gap-3 [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
        <Row items={ROW_A} className="row-a" />
        <Row items={ROW_B} className="row-b" />
      </div>
    </section>
  );
}
