"use client";

import { useRef, type ReactNode } from "react";

/** Leans toward the pointer with a soft glare. Mouse only; touch keeps it flat. */
export function TiltCard({ children, className = "", max = 9 }: { children: ReactNode; className?: string; max?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !el.current) return;
    const r = el.current.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const node = el.current;
      if (!node) return;
      node.style.setProperty("--rx", `${(0.5 - ny) * max}deg`);
      node.style.setProperty("--ry", `${(nx - 0.5) * max}deg`);
      node.style.setProperty("--gx", `${nx * 100}%`);
      node.style.setProperty("--gy", `${ny * 100}%`);
      node.style.setProperty("--glare", "1");
    });
  };

  const onLeave = () => {
    cancelAnimationFrame(frame.current);
    const node = el.current;
    if (!node) return;
    node.style.setProperty("--rx", "0deg");
    node.style.setProperty("--ry", "0deg");
    node.style.setProperty("--glare", "0");
  };

  return (
    <div className="[perspective:1100px]">
      <div
        ref={el}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        className={`relative transition-transform duration-500 ease-[var(--ease-out-expo)] [transform-style:preserve-3d] [transform:rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))] ${className}`}
      >
        {children}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-[var(--glare,0)] transition-opacity duration-500 [background:radial-gradient(circle_at_var(--gx,50%)_var(--gy,50%),rgba(255,255,255,0.55),transparent_45%)] mix-blend-soft-light"
        />
      </div>
    </div>
  );
}
