# Third-party notices

## t3code

Copyright (c) T3 Tools Inc.

Portions of the Hearth agent chat UI — timeline layout, composer structure, CSS
utilities (glass surfaces, live-tool shine, visible-animation gating), and
motion patterns — are adapted from [t3code](https://github.com/pingdotgg/t3code)
at commit `5623089`, licensed under the MIT License. Coding-specific branches
(diffs, terminals, worktrees, repos) were not ported.

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Room-size norms (ResPlan, Swiss Dwellings)

`src/systems/architecture/room-norms.json` holds room-size statistics computed
by `scripts/norms/build-room-norms.py` from two datasets, both licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No plans are
redistributed — only aggregate percentiles.

- **ResPlan: A Large-Scale Vector-Graph Dataset of 17,000 Residential Floor
  Plans** (2025). https://github.com/m-agour/ResPlan
- **Swiss Dwellings** (v3.0.0) — Archilyse AG, 2023.
  https://doi.org/10.5281/zenodo.7788422

## Geist Regular (Explore labels)

Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git).
`public/fonts/geist-regular.ttf` is the unmodified Geist Regular font bundled
with Next.js at `next/dist/compiled/@vercel/og/Geist-Regular.ttf`. It is
licensed under the SIL Open Font License, Version 1.1; the complete licence
is shipped alongside it in `public/fonts/OFL.txt`. Explore loads this local
font so architectural labels work offline.

## Three.js rounded geometry

The indexed rounding calculation in `src/explore/props/shapes.ts` is adapted
from Three.js `RoundedBoxGeometry`, retaining its silhouette and normals
while omitting texture coordinates that Hearth replaces.

The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## @img/sharp-libvips (libvips)

The packaged desktop app includes prebuilt libvips binaries from the
`@img/sharp-libvips-*` packages (used by `sharp` for pictures, shipped
since commit `1f4c22e`). Those binaries are licensed under the GNU Lesser
General Public License v3.0 or later (`LGPL-3.0-or-later`).

- License text: [GNU LGPL v3](https://www.gnu.org/licenses/lgpl-3.0.html)
  (LGPL-3.0 refers to the [GNU GPL v3](https://www.gnu.org/licenses/gpl-3.0.html)
  for terms it incorporates)
- Corresponding source for libvips: https://github.com/libvips/libvips
  (the version these packages currently ship is 8.18.6)
- Prebuilt packaging: https://github.com/lovell/sharp-libvips
  (the `@img/sharp-libvips-*` npm packages publish the matching source
  references with each binary)

LGPL-3.0 requires that we give you the license text and a way to get the
corresponding source. You may obtain that source from the repositories
above. Replacing the library is possible by swapping the platform package
under `node_modules`, subject to the LGPL.

## Pictures on the walls (Art Institute of Chicago, CC0)

The walkthrough hangs sixteen public-domain paintings from the Art Institute of
Chicago. Each museum record has `is_public_domain: true` and no copyright
notice. The museum offers images of public-domain works under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

The packed image, the list of works, and the source page for each one are in
`packages/look/src/props/art/` (`atlas.webp`, `catalog.ts`, `CREDITS.md`).
