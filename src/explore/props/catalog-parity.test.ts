import { expect, it } from 'vitest';
import { FURNISHING_TYPES, specFor } from '@hearth/look/props/catalog';
import { specFor as oldSize } from '@/systems/furnishings/catalog';
import { furnishingIntent } from '@hearth/look/props/defaults';
import { furnishingIntent as oldIntent } from '@/systems/finishes/defaults';
import { FIXTURE_PHYSICAL_DATA } from '@hearth/look/props/fixture-spec';
import { specFor as fixtureSpec } from '@/systems/plumbing/catalog';

it('keeps every asset dimension and default finish equal to the authoring catalogues', () => {
  for (const kind of FURNISHING_TYPES) {
    const { widthMm, depthMm, heightMm, elevationMm } = oldSize(kind);
    expect(specFor(kind), kind).toEqual({ widthMm, depthMm, heightMm, elevationMm });
    expect(furnishingIntent(kind), kind).toEqual(oldIntent(kind));
  }
  for (const [kind, spec] of Object.entries(FIXTURE_PHYSICAL_DATA)) {
    const old = fixtureSpec(kind as keyof typeof FIXTURE_PHYSICAL_DATA);
    expect([spec.widthMm, spec.depthMm, spec.heightMm], kind).toEqual([old.widthMm, old.depthMm, old.heightMm]);
  }
});
