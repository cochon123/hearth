"use client";

import { useRef, type ReactNode } from "react";
import { gsap, MOTION_OK, useGSAP } from "@/lib/gsap";

const INK = "#11171A";

type Sheet = { code: string; title: string; scale: string; drawing: ReactNode };

const SHEETS: Sheet[] = [
  {
    code: "A-101",
    title: "Floor plan",
    scale: "1:100",
    drawing: (
      <g>
        <rect x="40" y="30" width="240" height="150" fill="none" stroke={INK} strokeWidth="4" />
        <path d="M40 110H120M140 110H280M150 30V110M190 110V180M120 110V180" stroke={INK} strokeWidth="2" fill="none" />
        <rect x="280" y="90" width="70" height="90" fill="none" stroke={INK} strokeWidth="4" />
        <path d="M150 90a20 20 0 0 1 20-20" stroke={INK} strokeWidth=".8" fill="none" />
        <g fontSize="7" fontFamily="var(--font-geist-mono)" fill={INK} textAnchor="middle" letterSpacing=".8">
          <text x="95" y="72">LIVING</text>
          <text x="215" y="72">KITCHEN</text>
          <text x="80" y="148">BED 1</text>
          <text x="155" y="148">BATH</text>
          <text x="235" y="148">BED 2</text>
          <text x="315" y="138">BED 3</text>
        </g>
        <path d="M40 196h310M40 192v8M350 192v8" stroke={INK} strokeWidth=".6" />
        <text x="195" y="206" fontSize="6.5" textAnchor="middle" fontFamily="var(--font-geist-mono)" fill={INK}>
          13 000
        </text>
      </g>
    ),
  },
  {
    code: "A-201",
    title: "South elevation",
    scale: "1:100",
    drawing: (
      <g stroke={INK} fill="none">
        <path d="M20 180H360" strokeWidth="1.5" />
        <path d="M50 180V110H230V180M50 110L140 50L230 110" strokeWidth="2" />
        <path d="M230 180V100H340V180M222 100H348" strokeWidth="2" />
        <path d="M70 130h40v25H70zM160 130h40v25h-40zM130 180v-45h22v45" strokeWidth="1.2" />
        <path d="M245 115h80v60h-80zM272 115v60M298 115v60" strokeWidth="1.2" />
        <path d="M62 60h18v-18h-18z" strokeWidth="1.2" />
        {Array.from({ length: 16 }, (_, i) => (
          <path key={i} d={`M${60 + i * 11} ${110 - (i < 8 ? i : 15 - i) * 7.3}V${110}`} strokeWidth=".35" />
        ))}
      </g>
    ),
  },
  {
    code: "S-101",
    title: "Roof framing",
    scale: "1:100",
    drawing: (
      <g stroke="#B77A40" fill="none">
        <rect x="40" y="40" width="300" height="140" stroke={INK} strokeWidth="1" strokeDasharray="4 3" />
        <path d="M40 110H340" strokeWidth="5" />
        {Array.from({ length: 13 }, (_, i) => (
          <path key={i} d={`M${46 + i * 24} 40V180`} strokeWidth="2" />
        ))}
        <g fontSize="6.5" fontFamily="var(--font-geist-mono)" fill={INK} stroke="none">
          <text x="190" y="104" textAnchor="middle">RIDGE BEAM 90×300 GL</text>
          <text x="46" y="195">RAFTERS 45×195 @ 600</text>
        </g>
      </g>
    ),
  },
  {
    code: "M-101",
    title: "Plumbing & electrical",
    scale: "1:100",
    drawing: (
      <g fill="none">
        <rect x="40" y="30" width="300" height="150" stroke={INK} strokeOpacity=".35" strokeWidth="3" />
        <path d="M60 170V60H300" stroke="#2F7FD0" strokeWidth="2" />
        <path d="M70 170V70H290V120" stroke="#E0533D" strokeWidth="2" />
        <path d="M200 180V140H260" stroke="#56646B" strokeWidth="3" />
        <path d="M320 50H110V100M110 50V140H250M320 50V160" stroke="#EAA530" strokeWidth="1.3" strokeDasharray="4 3" />
        {[
          [110, 100],
          [250, 140],
          [180, 80],
          [320, 160],
        ].map(([x, y]) => (
          <circle key={`${x}${y}`} cx={x} cy={y} r="6" stroke="#EAA530" strokeWidth="1.3" fill="#fff" />
        ))}
        <rect x="312" y="42" width="16" height="16" fill={INK} />
      </g>
    ),
  },
  {
    code: "Q-001",
    title: "Quantities & prices",
    scale: "—",
    drawing: (
      <g fontFamily="var(--font-geist-mono)" fontSize="8" fill={INK}>
        {[
          ["01", "Concrete slab", "18.6 m³", "$4,650"],
          ["02", "Wall framing", "214 studs", "$6,420"],
          ["03", "Roof panels", "142 m²", "$9,940"],
          ["04", "Windows & doors", "13", "$14,300"],
          ["05", "Supply & drain pipe", "96 m", "$2,880"],
          ["06", "Cable & devices", "310 m", "$3,720"],
          ["07", "Ducting & registers", "38 m", "$2,660"],
        ].map((r, i) => (
          <g key={r[0]} transform={`translate(30 ${36 + i * 19})`}>
            <text x="0">{r[0]}</text>
            <text x="24">{r[1]}</text>
            <text x="220" textAnchor="end" fillOpacity=".55">
              {r[2]}
            </text>
            <text x="320" textAnchor="end">
              {r[3]}
            </text>
            <path d="M0 6H320" stroke={INK} strokeOpacity=".12" />
          </g>
        ))}
        <text x="30" y="186" fontSize="9">
          ESTIMATE
        </text>
        <text x="350" y="186" fontSize="10" textAnchor="end">
          $186,400
        </text>
      </g>
    ),
  },
];

const FORMATS = [
  { name: "Drawing set", note: "Plans, elevations and sections as a PDF, ready to print." },
  { name: "CAD drawings", note: "DXF, for any drafting program your builder uses." },
  { name: "BIM model", note: "IFC that opens in Revit and FreeCAD, for your architect." },
  { name: "Quantities & prices", note: "A spreadsheet a contractor can price from." },
];

export function Deliverables() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      gsap.matchMedia().add(
        { motion: MOTION_OK, wide: "(min-width: 768px)" },
        (ctx) => {
          const { motion, wide } = ctx.conditions as { motion: boolean; wide: boolean };
          const sheets = gsap.utils.toArray<HTMLElement>(".sheet");
          const n = sheets.length;
          const mid = (n - 1) / 2;

          const fanned = (i: number) => {
            const k = i - mid;
            return wide
              ? { xPercent: -50 + k * 34, yPercent: -50 + Math.abs(k) * 6, rotateZ: k * 5, rotateX: 0, rotateY: -k * 9, z: -Math.abs(k) * 70 }
              : { xPercent: -50 + k * 9, yPercent: -50 + k * 13, rotateZ: k * 3, rotateX: 0, rotateY: 0, z: -Math.abs(k) * 30 };
          };
          const stacked = (i: number) => ({
            xPercent: -50,
            yPercent: -50 - i * 1.5,
            rotateX: 58,
            rotateZ: -14 + i * 2.5,
            rotateY: 0,
            z: i * 10,
          });

          if (!motion) {
            sheets.forEach((s, i) => gsap.set(s, fanned(i)));
            return;
          }

          sheets.forEach((s, i) => gsap.set(s, stacked(i)));
          const tl = gsap.timeline({
            scrollTrigger: { trigger: root.current, start: "top top", end: "bottom bottom", scrub: 0.7 },
          });
          sheets.forEach((s, i) => {
            tl.to(s, { ...fanned(i), ease: "power2.inOut", duration: 1 }, 0.1 + i * 0.08);
          });
          tl.from(".fmt", { opacity: 0, x: -20, stagger: 0.12, duration: 0.4 }, 0.2);
          tl.to({}, { duration: 0.4 });
        },
      );
    },
    { scope: root },
  );

  return (
    <section id="deliverables" ref={root} data-nav="light" className="relative h-[280vh] bg-paper-2 motion-reduce:h-[100svh]" aria-label="What you get">
      <div className="sticky top-0 flex h-[100svh] flex-col overflow-hidden md:flex-row">
        <div className="relative z-10 flex flex-col justify-center px-6 pt-24 md:w-[42%] md:py-0 md:pl-[6vw]">
          <p className="font-mono text-[11px] tracking-[0.3em] text-clay uppercase">05 · What you get</p>
          <h2 className="mt-5 max-w-md font-serif text-[clamp(2.3rem,5vw,4.4rem)] leading-[0.98] text-balance text-ink">
            Plans a builder can <em className="text-clay">actually price.</em>
          </h2>
          <ul className="mt-8 hidden space-y-4 md:block">
            {FORMATS.map((f) => (
              <li key={f.name} className="fmt flex gap-3">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-clay" />
                <div>
                  <p className="text-[16px] font-medium text-ink">{f.name}</p>
                  <p className="text-[14px] text-ink/55">{f.note}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 max-w-sm text-[15px] text-ink/60 md:hidden">
            A printable drawing set, CAD drawings, a BIM model for Revit and FreeCAD, and a priced list of quantities.
          </p>
        </div>

        <div className="relative flex-1 [perspective:1800px]">
          <div className="absolute inset-0 [transform-style:preserve-3d]">
            {SHEETS.map((s, i) => (
              <div
                key={s.code}
                className="sheet absolute top-1/2 left-1/2 w-[min(64vw,300px)] md:w-[min(30vw,400px)]"
                style={{ zIndex: i }}
              >
                <div className="aspect-[1.414] overflow-hidden rounded-[6px] border border-ink/10 bg-white shadow-[0_30px_60px_-25px_rgba(17,23,26,0.45)]">
                  <svg viewBox="0 0 380 269" className="h-full w-full">
                    <rect x="8" y="8" width="364" height="253" fill="none" stroke={INK} strokeOpacity=".5" strokeWidth=".8" />
                    <g transform="translate(0 6)">{s.drawing}</g>
                    <g transform="translate(236 226)" fontFamily="var(--font-geist-mono)" fill={INK}>
                      <rect width="136" height="35" fill="#fff" stroke={INK} strokeOpacity=".5" strokeWidth=".8" />
                      <text x="6" y="11" fontSize="6.5" letterSpacing=".8">
                        HEARTH · WILLOW LANE
                      </text>
                      <text x="6" y="22" fontSize="7.5">
                        {s.title}
                      </text>
                      <text x="6" y="31" fontSize="5.5" fillOpacity=".55">
                        Scale {s.scale}
                      </text>
                      <text x="130" y="30" fontSize="10" textAnchor="end">
                        {s.code}
                      </text>
                    </g>
                  </svg>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
