/** Nominal sawn timber sections in tenths of a millimetre. The comparison
 * uses the span solver's 45 × 240 reference section at 400 mm centres.
 * These are layout estimates, with out-of-range spans reported separately.
 */
export interface SpanSection {
  width: number;
  depth: number;
  spacing: number;
  span: number;
  limit: number;
}

const DEPTHS = [1450, 1950, 2400];
const WIDTH = 450;
const SPACING = 4000;
const REFERENCE_DEPTH = DEPTHS[DEPTHS.length - 1]!;

export function spanSection(span: number, limit: number, spacing = SPACING): SpanSection {
  // Preserve the implied stiffness-to-span ratio of the reference joists.
  const required = REFERENCE_DEPTH * span / limit * Math.cbrt(spacing / SPACING);
  return { width: WIDTH, depth: DEPTHS.find(d => d >= required) ?? REFERENCE_DEPTH, spacing, span, limit };
}
