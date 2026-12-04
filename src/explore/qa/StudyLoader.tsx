"use client";

import { lazyComponent } from "@/lib/lazy-component";

const Study = lazyComponent(() => import("./Study"));
export function StudyLoader({ house = false }: { house?: boolean }) { return <Study house={house} />; }
