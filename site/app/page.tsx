import { Nav } from "@/components/Nav";
import { SmoothScroll } from "@/components/SmoothScroll";
import { Hero } from "@/components/hero/Hero";
import { BuildSequence } from "@/components/build/BuildSequence";
import { Manifesto } from "@/components/sections/Manifesto";
import { RulesMarquee } from "@/components/sections/RulesMarquee";
import { Systems } from "@/components/sections/Systems";
import { StudioShowcase } from "@/components/sections/StudioShowcase";
import { Deliverables } from "@/components/sections/Deliverables";
import { FinalCta } from "@/components/sections/FinalCta";

export default function Home() {
  return (
    <>
      <SmoothScroll />
      <Nav />
      <main>
        <Hero />
        <BuildSequence />
        <Manifesto />
        <RulesMarquee />
        <Systems />
        <StudioShowcase />
        <Deliverables />
        <FinalCta />
      </main>
    </>
  );
}
