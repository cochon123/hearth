"use client";

import { forwardRef } from "react";
import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette, wrapEffect } from "@react-three/postprocessing";
import { EffectComposer as Composer, ToneMappingMode } from "postprocessing";
import { HalfFloatType } from "three";
import type { ExploreQuality } from "../contracts";
import { KeepRendererSize } from "@/lib/keep-renderer-size";
import { LOOK } from "./look";
import { configureAmbientPass } from "./ao-lifecycle";
import { ExploreSunbeams } from "./sunbeams";
import { GradeEffect } from "./grade";

const Grade = wrapEffect(GradeEffect);

/** HDR contact shadows and restrained glow preserve detail in bright window light; the grade gives the photographic finish. */
export const ExplorePost = forwardRef<Composer, { quality: ExploreQuality; northDeg?: number }>(function ExplorePost({ quality, northDeg = 0 }, ref) {
  return (
    <>
      <KeepRendererSize />
      <EffectComposer ref={ref} multisampling={quality === "smooth" ? 0 : 2} frameBufferType={HalfFloatType}>
        {quality !== "smooth" ? <N8AO ref={configureAmbientPass} halfRes aoRadius={LOOK.ao.radius} intensity={LOOK.ao.intensity} distanceFalloff={LOOK.ao.falloff} aoSamples={LOOK.ao.samples} denoiseSamples={4} /> : <></>}
        <ExploreSunbeams quality={quality} northDeg={northDeg} />
        <Bloom mipmapBlur luminanceThreshold={LOOK.bloom.threshold} luminanceSmoothing={LOOK.bloom.smoothing} intensity={LOOK.bloom.intensity} />
        <ToneMapping mode={ToneMappingMode.AGX} />
        <Grade />
        <Vignette eskil={false} offset={LOOK.vignette.offset} darkness={LOOK.vignette.darkness} />
      </EffectComposer>
    </>
  );
});
