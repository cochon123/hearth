"use client";

import { useEffect, useRef, type RefObject } from "react";

type Ember = { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; hue: number; sway: number };

/**
 * Sparks drifting up from the chimney in the logo, plus a slow ambient rise
 * across the whole hero. Pauses when off screen or when motion is reduced.
 */
export function EmberField({ source, className }: { source: RefObject<Element | null>; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.clientWidth;
      h = c.clientHeight;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(c);

    const max = w < 700 ? 45 : 90;
    const embers: Ember[] = [];
    let origin = { x: w / 2, y: h / 2, s: 1 };
    let frame = 0;

    const spawn = (fromFire: boolean): Ember => {
      const x = fromFire ? origin.x + (Math.random() - 0.5) * 18 * origin.s : Math.random() * w;
      const y = fromFire ? origin.y - Math.random() * 10 * origin.s : h + 10;
      return {
        x,
        y,
        vx: (Math.random() - 0.5) * 0.25,
        vy: -(fromFire ? 0.5 + Math.random() * 1.1 : 0.25 + Math.random() * 0.5),
        life: 0,
        max: fromFire ? 90 + Math.random() * 120 : 280 + Math.random() * 260,
        r: fromFire ? 0.8 + Math.random() * 1.8 : 0.6 + Math.random() * 1.4,
        hue: 18 + Math.random() * 26,
        sway: Math.random() * Math.PI * 2,
      };
    };

    let raf = 0;
    let visible = true;
    const io = new IntersectionObserver(([e]) => {
      visible = Boolean(e?.isIntersecting);
      if (visible && !raf) raf = requestAnimationFrame(loop);
    });
    io.observe(c);

    function loop() {
      raf = 0;
      if (!visible || !ctx) return;
      frame++;
      if (frame % 20 === 1 && source.current) {
        const r = source.current.getBoundingClientRect();
        const cr = c!.getBoundingClientRect();
        origin = { x: r.left + r.width / 2 - cr.left, y: r.top + r.height * 0.55 - cr.top, s: Math.max(0.6, r.width / 40) };
      }
      if (embers.length < max && Math.random() < 0.55) embers.push(spawn(Math.random() < 0.62));

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i]!;
        e.life++;
        e.sway += 0.04;
        e.x += e.vx + Math.sin(e.sway) * 0.25;
        e.y += e.vy;
        e.vy *= 0.999;
        const t = e.life / e.max;
        if (t >= 1 || e.y < -20) {
          embers.splice(i, 1);
          continue;
        }
        const a = Math.sin(t * Math.PI) * (0.55 + Math.random() * 0.25);
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r * 4);
        g.addColorStop(0, `hsla(${e.hue + 12}, 100%, 72%, ${a})`);
        g.addColorStop(0.4, `hsla(${e.hue}, 100%, 58%, ${a * 0.35})`);
        g.addColorStop(1, `hsla(${e.hue}, 100%, 50%, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * 4, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, [source]);

  return <canvas ref={canvas} className={className} aria-hidden />;
}
