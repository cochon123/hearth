"use client";

import { useEffect, useState } from "react";
import { HearthLogo } from "@/editor/experience/HearthLogo";
import { readPrintHouse } from "@/export/print-house";
import { requestDelivery } from "@/delivery/client";

/** Preview the finished PDF. Drawing composition stays entirely on the service. */
export default function PrintPage() {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const house = readPrintHouse();
    const prepare = async () => {
      if (!house) throw new Error("Open a house in the studio and choose Print sheet set again.");
      const response = await requestDelivery({ kind: "print", ...house }, controller.signal);
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    };
    void prepare().catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not prepare the drawing set.");
    });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, []);
  if (url) return <iframe title="Drawing set" src={url} className="h-dvh w-full border-0" />;
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-white px-6 text-center text-[#1a1a1a]" role="status">
      <HearthLogo size={48} alt="Hearth" className="rounded-none" />
      <p className="text-sm">{error ?? "Preparing drawing set…"}</p>
    </div>
  );
}
