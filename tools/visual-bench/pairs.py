#!/usr/bin/env python3
"""
Old-against-new picture pairs from two bench runs, small enough for a pull request, and how much each pair differs.

  python3 tools/visual-bench/pairs.py <out dir> <tag>=<old run dir>,<new run dir>[,<run label prefix old>,<new>] ...

e.g. after `bench.mjs --label f-willow-0 --out /tmp/f-willow-0 ...` and the same with `-1`:

  python3 tools/visual-bench/pairs.py docs/pr-pictures/walkthrough-floors sample=/tmp/f-willow-0,/tmp/f-willow-1,f-willow-0,f-willow-1

Takes every `<label>-walk-*.png` of the old run that the new run has too, puts them side by side (old left, new right, 560 px each, JPEG), and prints the mean grey-level difference and the share of
pixels that differ by more than 24 (render noise is under one level on average and 0.1% of pixels). Needs Pillow.
"""
import glob
import os
import sys

from PIL import Image, ImageChops, ImageDraw

W = 560


def main() -> None:
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    total = 0
    for spec in sys.argv[2:]:
        tag, rest = spec.split("=", 1)
        old_dir, new_dir, old_label, new_label = (rest.split(",") + [None, None])[:4]
        old_label = old_label or os.path.basename(old_dir.rstrip("/"))
        new_label = new_label or os.path.basename(new_dir.rstrip("/"))
        for f in sorted(glob.glob(f"{old_dir}/{old_label}-walk-*.png")):
            shot = os.path.basename(f)[len(old_label) + len("-walk-"):-len(".png")]
            g = f"{new_dir}/{new_label}-walk-{shot}.png"
            if not os.path.exists(g):
                continue
            a = Image.open(f).convert("RGB")
            b = Image.open(g).convert("RGB")
            px = list(ImageChops.difference(a, b).convert("L").tobytes())
            h = int(a.height * W / a.width)
            pair = Image.new("RGB", (W * 2 + 6, h + 22), (255, 255, 255))
            pair.paste(a.resize((W, h), Image.LANCZOS), (0, 22))
            pair.paste(b.resize((W, h), Image.LANCZOS), (W + 6, 22))
            d = ImageDraw.Draw(pair)
            d.text((6, 5), f"{tag} - {shot} - old", fill=(0, 0, 0))
            d.text((W + 12, 5), "new", fill=(0, 0, 0))
            name = f"{tag}-{shot}.jpg"
            pair.save(f"{out}/{name}", quality=72, optimize=True)
            kb = os.path.getsize(f"{out}/{name}") // 1024
            total += kb
            print(f"{name:34s} {kb:4d} KB  mean diff {sum(px) / len(px):5.2f}  over 24: {sum(1 for v in px if v > 24) / len(px) * 100:5.2f}%")
    print("total KB", total)


if __name__ == "__main__":
    main()
