"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { gsap, MOTION_OK, ScrollTrigger, useGSAP } from "@/lib/gsap";
import { BASE_LINES, D, H, iso, path, R, VIEWBOX, W, type P3 } from "./iso";
import { TiltCard } from "./TiltCard";

type Trade = {
  name: string;
  color: string;
  text: string;
  covers: string[];
  art: ReactNode;
};

/* ---- Drawing helpers ------------------------------------------------------ */

function Stroke({ d, color, w = 2, flow }: { d: string; color: string; w?: number; flow?: boolean }) {
  return (
    <path
      d={d}
      pathLength={1}
      className={flow ? "flow" : "draw"}
      stroke={color}
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );
}

function Face({ points, color, opacity = 0.14 }: { points: P3[]; color: string; opacity?: number }) {
  return <path d={path(points, true)} fill={color} className="fade" style={{ ["--o" as string]: opacity }} />;
}

function Dot({ at, color, r = 3.5 }: { at: P3; color: string; r?: number }) {
  const [x, y] = iso(at);
  return <circle cx={x} cy={y} r={r} fill={color} className="fade" style={{ ["--o" as string]: 1 }} />;
}

function Box({ from, to, color }: { from: P3; to: P3; color: string }) {
  const [x0, y0, z0] = from;
  const [x1, y1, z1] = to;
  return (
    <g className="fade" style={{ ["--o" as string]: 1 }}>
      <path d={path([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], true)} fill={color} opacity={0.9} />
      <path d={path([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], true)} fill={color} opacity={0.7} />
      <path d={path([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], true)} fill={color} opacity={0.55} />
    </g>
  );
}

function House({ children }: { children: ReactNode }) {
  return (
    <svg viewBox={VIEWBOX} className="h-full max-h-[260px] w-full overflow-visible" aria-hidden>
      <g stroke="#11171A" strokeOpacity={0.16} strokeWidth={1.2} fill="none">
        {BASE_LINES.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      {children}
    </svg>
  );
}

const CLAY = "#C4643E";
const TIMBER = "#C98D52";
const WATER = "#2F7FD0";
const HOT = "#E0533D";
const WASTE = "#56646B";
const VOLT = "#EAA530";
const AIR = "#7F98A5";

const TRADES: Trade[] = [
  {
    name: "Architecture",
    color: CLAY,
    text: "Rooms, walls, doors, windows and the roof — laid out around how you actually live.",
    covers: ["Floor plans", "Daylight", "Circulation"],
    art: (
      <House>
        <Face points={[[0, 0, D], [W, 0, D], [W, H, D], [0, H, D]]} color={CLAY} opacity={0.1} />
        <Face points={[[W, 0, 0], [W, 0, D], [W, H, D], [W, H, 0]]} color={CLAY} opacity={0.06} />
        <Face points={[[0, H, D], [W, H, D], [W, R, D / 2], [0, R, D / 2]]} color={CLAY} opacity={0.55} />
        <Stroke color={CLAY} d={path([[0.8, 1, D], [2.2, 1, D], [2.2, 2, D], [0.8, 2, D]], true)} />
        <Stroke color={CLAY} d={path([[3.1, 0, D], [3.9, 0, D], [3.9, 2.1, D], [3.1, 2.1, D]], true)} />
        <Stroke color={CLAY} d={path([[4.5, 1, D], [5.5, 1, D], [5.5, 2, D], [4.5, 2, D]], true)} />
        <Stroke color={CLAY} d={path([[W, 0.9, 0.9], [W, 0.9, 2.9], [W, 2.1, 2.9], [W, 2.1, 0.9]], true)} />
        <Stroke color={CLAY} w={2.4} d={path([[0, H, D], [W, H, D], [W, R, D / 2], [0, R, D / 2]], true)} />
      </House>
    ),
  },
  {
    name: "Structure",
    color: TIMBER,
    text: "Posts, beams and rafters, sized for their spans, with every load carried down to the ground.",
    covers: ["Load paths", "Beam spans", "Lintels"],
    art: (
      <House>
        {[0, 1, 2, 3, 4, 5, 6].map((x) => (
          <Stroke key={`r${x}`} color={TIMBER} w={2.2} d={path([[x, H, D], [x, R, D / 2]])} />
        ))}
        {[0, 1, 2, 3, 4, 5, 6].map((x) => (
          <Stroke key={`j${x}`} color={TIMBER} w={1.4} d={path([[x, 0.05, 0], [x, 0.05, D]])} />
        ))}
        <Stroke color={TIMBER} w={5} d={path([[0, R, D / 2], [W, R, D / 2]])} />
        <Stroke color={TIMBER} w={4} d={path([[0, 0, D], [0, H, D]])} />
        <Stroke color={TIMBER} w={4} d={path([[W, 0, D], [W, H, D]])} />
        <Stroke color={TIMBER} w={4} d={path([[W, 0, 0], [W, H, 0]])} />
        <Stroke color={TIMBER} w={4} d={path([[0, H, D], [W, H, D]])} />
      </House>
    ),
  },
  {
    name: "Plumbing",
    color: WATER,
    text: "Hot and cold to every fixture, drains that fall the right way, and a vent near every trap.",
    covers: ["Supply", "Drains & vents", "Water heater"],
    art: (
      <House>
        <Stroke color={WATER} w={2.6} d={path([[-1.6, -0.4, 1.2], [1.5, -0.4, 1.2], [1.5, 0.5, 1.2], [4.2, 0.5, 1.2], [4.2, 1, 1.2]])} />
        <Stroke color={HOT} w={2.6} d={path([[1.8, 1.5, 1.6], [1.8, 2.3, 1.6], [4.5, 2.3, 1.6], [4.5, 1, 1.6]])} />
        <Stroke color={WASTE} w={4} d={path([[3.2, -0.8, 0.6], [3.2, R + 0.7, 0.6]])} />
        <Stroke color={WASTE} w={3} d={path([[4.3, 0.8, 1.3], [3.2, 0.5, 0.6]])} />
        <Box from={[1.5, 0, 1.4]} to={[2.1, 1.5, 1.9]} color={HOT} />
        <Box from={[3.9, 0.8, 1.1]} to={[4.8, 1, 1.8]} color={WATER} />
      </House>
    ),
  },
  {
    name: "Electrical",
    color: VOLT,
    text: "A panel with room to grow, circuits within load, outlets where you need them and alarms where they must be.",
    covers: ["Circuits", "Lighting", "Smoke & CO"],
    art: (
      <House>
        <Box from={[0.1, 1.2, 0.2]} to={[0.4, 2, 0.8]} color="#2B3539" />
        <Stroke color={VOLT} w={2} d={path([[0.3, 2, 0.5], [0.3, 2.5, 0.5], [5.4, 2.5, 0.5]])} />
        {[1.4, 3, 4.6].map((x) => (
          <Stroke key={x} color={VOLT} w={2} d={path([[x, 2.5, 0.5], [x, 2.5, 2.4]])} />
        ))}
        <Stroke color={VOLT} w={2} d={path([[5.4, 2.5, 0.5], [5.4, 0.4, 0.5], [5.4, 0.4, 3.4]])} />
        {[1.4, 3, 4.6].map((x) => (
          <Dot key={`b${x}`} at={[x, 2.45, 2.4]} color={VOLT} r={5} />
        ))}
        <Dot at={[5.4, 0.4, 3.4]} color={VOLT} r={3.5} />
        <Dot at={[5.4, 0.4, 2]} color={VOLT} r={3.5} />
      </House>
    ),
  },
  {
    name: "Heating & air",
    color: AIR,
    text: "Heat loss worked out room by room, then equipment, ducts and registers sized to match.",
    covers: ["Room loads", "Ducts", "Equipment"],
    art: (
      <House>
        <Box from={[6.7, 0, 0.3]} to={[7.8, 0.8, 1.2]} color={AIR} />
        <Stroke color={AIR} w={7} d={path([[7.2, 0.8, 0.75], [7.2, 2.95, 0.75], [0.6, 2.95, 0.75]])} />
        <Stroke color="#ffffff" w={2} flow d={path([[7.2, 0.8, 0.75], [7.2, 2.95, 0.75], [0.6, 2.95, 0.75]])} />
        {[1.5, 3.4, 5.2].map((x) => (
          <Stroke key={x} color={AIR} w={5} d={path([[x, 2.95, 0.75], [x, 2.95, 2.6], [x, 2.62, 2.6]])} />
        ))}
      </House>
    ),
  },
  {
    name: "Build sheet",
    color: "#11171A",
    text: "Every stud, panel, pipe and cable counted and priced — updated the moment the house changes.",
    covers: ["Quantities", "Prices", "Always current"],
    art: (
      <div className="w-full max-w-[290px] rounded-2xl border border-ink/10 bg-paper/60 p-4 font-mono text-[11.5px] text-ink/75">
        {[
          ["Concrete slab", "18.6 m³"],
          ["Wall framing", "214 studs"],
          ["Roof panels", "142 m²"],
          ["Windows", "11"],
          ["Supply pipe", "64 m"],
          ["Cable", "310 m"],
          ["Ducting", "38 m"],
        ].map(([k, v], i) => (
          <div key={k} className="fade flex justify-between border-b border-dashed border-ink/10 py-1.5" style={{ transitionDelay: `${0.1 + i * 0.08}s`, ["--o" as string]: 1 }}>
            <span>{k}</span>
            <span className="text-ink">{v}</span>
          </div>
        ))}
        <div className="fade mt-2 flex justify-between pt-1 text-[13px] text-ink" style={{ transitionDelay: "0.8s", ["--o" as string]: 1 }}>
          <span>Estimate</span>
          <span className="font-medium">$186,400</span>
        </div>
      </div>
    ),
  },
];

/* ---- Section ---------------------------------------------------------------- */

export function Systems() {
  const root = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);

  // Cards sketch themselves in as they slide into view.
  useEffect(() => {
    const cards = root.current?.querySelectorAll<HTMLElement>("[data-card]");
    if (!cards) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) e.target.setAttribute("data-in", "");
      },
      { threshold: 0.35 },
    );
    cards.forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, []);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        setPinned(true);
        const sec = root.current!;
        const tr = track.current!;
        const distance = () => Math.max(0, tr.scrollWidth - window.innerWidth);
        const size = () => {
          sec.style.height = `${distance() + window.innerHeight}px`;
        };
        size();
        const ro = new ResizeObserver(() => {
          size();
          ScrollTrigger.refresh();
        });
        ro.observe(tr);

        gsap.to(tr, {
          x: () => -distance(),
          ease: "none",
          scrollTrigger: {
            trigger: sec,
            start: "top top",
            end: () => `+=${distance()}`,
            scrub: 0.6,
            invalidateOnRefresh: true,
            onUpdate: (self) => {
              if (bar.current) bar.current.style.transform = `scaleX(${self.progress})`;
            },
          },
        });
        return () => {
          ro.disconnect();
          sec.style.height = "";
        };
      });
      mm.add("(prefers-reduced-motion: reduce)", () => setPinned(false));
    },
    { scope: root },
  );

  return (
    <section id="systems" ref={root} data-nav="light" className="relative bg-paper" aria-label="Every trade">
      <div className={`${pinned ? "sticky top-0 h-[100svh] overflow-hidden" : "overflow-x-auto py-24"} drafting-grid`}>
        <div ref={track} className="flex h-full w-max items-center gap-5 px-[6vw] sm:gap-7">
          <div className="flex w-[84vw] shrink-0 flex-col justify-center pr-4 sm:w-[520px]">
            <p className="font-mono text-[11px] tracking-[0.3em] text-clay uppercase">03 · Every trade</p>
            <h2 className="mt-5 font-serif text-[clamp(2.6rem,6vw,5rem)] leading-[0.95] text-balance text-ink">
              Six trades. One house. <em className="text-clay">One conversation.</em>
            </h2>
            <p className="mt-6 max-w-md text-[16px] leading-relaxed text-ink/60">
              A real house is more than walls. Hearth designs every system that goes into it — and keeps them in agreement
              with each other.
            </p>
            <p className="mt-10 flex items-center gap-3 font-mono text-[11px] tracking-[0.2em] text-ink/40 uppercase">
              Keep scrolling
              <svg viewBox="0 0 24 8" className="h-2 w-8" fill="none" stroke="currentColor" strokeWidth="1.3">
                <path d="M0 4h22m-4-3 4 3-4 3" />
              </svg>
            </p>
          </div>

          {TRADES.map((t, i) => (
            <TiltCard key={t.name} className="rounded-[30px]">
              <article
                data-card
                className="group flex h-[min(76svh,600px)] w-[84vw] shrink-0 flex-col rounded-[30px] border border-ink/8 bg-white/85 p-6 shadow-[0_40px_80px_-40px_rgba(17,23,26,0.35)] backdrop-blur sm:w-[410px] sm:p-7"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] tracking-[0.2em] text-ink/40">0{i + 1} / 06</span>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center py-4">{t.art}</div>
                <h3 className="font-serif text-[2.4rem] leading-none text-ink">{t.name}</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-ink/60">{t.text}</p>
                <div className="mt-5 flex flex-wrap gap-1.5">
                  {t.covers.map((c) => (
                    <span key={c} className="rounded-full bg-ink/[0.04] px-3 py-1 text-[12px] text-ink/65">
                      {c}
                    </span>
                  ))}
                </div>
              </article>
            </TiltCard>
          ))}

          <div className="flex w-[84vw] shrink-0 flex-col justify-center pl-4 sm:w-[500px]">
            <h3 className="font-serif text-[clamp(2.2rem,4.6vw,3.8rem)] leading-[1] text-ink">
              Move a wall, and <em className="text-clay">everything follows.</em>
            </h3>
            <p className="mt-5 max-w-sm text-[16px] leading-relaxed text-ink/60">
              The pipes, wires, ducts and the price all move with it. One house, always in sync — no coordination meetings.
            </p>
          </div>
        </div>
        {pinned && (
          <div className="absolute inset-x-[6vw] bottom-8 h-px bg-ink/10">
            <div ref={bar} className="h-full origin-left scale-x-0 bg-clay" />
          </div>
        )}
      </div>
    </section>
  );
}
