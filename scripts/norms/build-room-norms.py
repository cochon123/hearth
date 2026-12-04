#!/usr/bin/env python3
"""Build packages/engine/src/systems/architecture/room-norms.json from open floor-plan datasets.

Sources (both CC BY 4.0, commercial use allowed):
  - ResPlan: 17,000 residential units from South Asian listings.
    https://github.com/m-agour/ResPlan  (unzip ResPlan.zip -> ResPlan.pkl)
  - Swiss Dwellings v3: ~45,000 architect-drawn Swiss apartments.
    https://zenodo.org/records/7788422  (unzip -> geometries.csv)

Each room is measured the way Hearth measures it at runtime
(packages/engine/src/systems/architecture/room-norms.ts):
  area        net floor area, m²
  clear width twice the distance from the pole of inaccessibility to the
              boundary (a rectangle's short side), m
  elongation  area / clear width² (a rectangle's long:short ratio)

Bands per measure:
  low      1st percentile of the more lenient dataset (smallest value)
  typical  median, both datasets weighted equally
  high     99th percentile of the more lenient dataset (largest value)
Taking the lenient region keeps a local habit (big Swiss bedrooms, tiny
South Asian WCs) from becoming a rule for everyone: at least 99 in 100
rooms in *each* dataset clear the band.

Usage:
  uv run --with shapely --with numpy scripts/norms/build-room-norms.py \
    --resplan /path/ResPlan.pkl --split /path/split.json \
    --swiss /path/geometries.csv \
    --out packages/engine/src/systems/architecture/room-norms.json
"""
from __future__ import annotations

import argparse
import csv
import json
import pickle
import sys
from collections import defaultdict

import numpy as np
from shapely import wkt
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import polylabel

# ResPlan's "living" also holds halls and circulation, so only Swiss living
# rooms describe a living room.
RESPLAN_TYPES = {"bedroom": "bedroom", "bathroom": "bathroom", "kitchen": "kitchen"}
# Swiss plans call most bedrooms plain "ROOM" (the Zimmer of a 3.5-Zimmer flat).
SWISS_TYPES = {
    "BEDROOM": "bedroom",
    "ROOM": "bedroom",
    "BATHROOM": "bathroom",
    "KITCHEN": "kitchen",
    "LIVING_ROOM": "living",
    "LIVING_DINING": "living",
    "DINING": "dining",
    "CORRIDOR": "hall",
    "CORRIDORS_AND_HALLS": "hall",
}
# Which measures each Hearth room type is checked on.
MEASURES = {
    "bedroom": ("areaM2", "clearWidthM", "elongation"),
    "bathroom": ("areaM2", "clearWidthM"),
    "kitchen": ("areaM2", "clearWidthM", "elongation"),
    "living": ("areaM2", "clearWidthM", "elongation"),
    "dining": ("areaM2", "clearWidthM", "elongation"),
    "hall": ("clearWidthM",),
}
MIN_ROOM_M2 = 0.5
MIN_SAMPLES = 500
LOW_PCT, HIGH_PCT = 1, 99


def polygons(geom):
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]


def measure(poly: Polygon, scale: float = 1.0):
    """(area m², clear width m, elongation) or None for slivers."""
    area = poly.area * scale * scale
    if area < MIN_ROOM_M2:
        return None
    shape = poly.simplify(0.02 / scale)
    if shape.is_empty or not isinstance(shape, Polygon):
        shape = poly
    try:
        radius = polylabel(shape, tolerance=0.01 / scale).distance(shape.exterior) * scale
    except Exception:
        return None
    width = 2 * radius
    if width <= 0:
        return None
    return area, width, area / (width * width)


class Source:
    def __init__(self, name: str, url: str):
        self.name, self.url = name, url
        self.homes = 0
        self.rooms: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))

    def add_room(self, room_type: str, m) -> bool:
        if m is None:
            return False
        area, width, elong = m
        bucket = self.rooms[room_type]
        bucket["areaM2"].append(area)
        bucket["clearWidthM"].append(width)
        bucket["elongation"].append(elong)
        return True


def load_resplan(path: str, split: str | None) -> Source:
    src = Source("ResPlan", "https://github.com/m-agour/ResPlan")
    skip = set(json.load(open(split))["augmented"]) if split else set()
    with open(path, "rb") as f:
        plans = pickle.load(f)
    for plan in plans:
        if plan.get("id") in skip:
            continue
        inner, wall = plan.get("inner"), plan.get("wall")
        if inner is None or inner.is_empty or not plan.get("area"):
            continue
        # Pixel coordinates; `area` is the gross unit area in m², walls
        # included. This scale gives the paper's 21 cm median wall.
        denom = inner.area + (wall.area if wall is not None else 0.0)
        if denom <= 0:
            continue
        scale = (plan["area"] / denom) ** 0.5
        src.homes += 1
        for label, hearth in RESPLAN_TYPES.items():
            for poly in polygons(plan.get(label)):
                src.add_room(hearth, measure(poly, scale))
    return src


def load_swiss(path: str) -> Source:
    src = Source("Swiss Dwellings", "https://zenodo.org/records/7788422")
    csv.field_size_limit(sys.maxsize)
    # Floors built from the same plan repeat the same rooms; keep one floor per plan.
    floor_for_plan: dict[str, str] = {}
    homes: set[tuple[str, str]] = set()
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            if row["entity_type"] != "area" or row["unit_usage"] != "RESIDENTIAL":
                continue
            plan_key = f'{row["site_id"]}:{row["plan_id"]}'
            if floor_for_plan.setdefault(plan_key, row["floor_id"]) != row["floor_id"]:
                continue
            homes.add((row["site_id"], row["apartment_id"]))
            hearth = SWISS_TYPES.get(row["entity_subtype"])
            if hearth is None:
                continue
            try:
                geom = wkt.loads(row["geometry"])
            except Exception:
                continue
            for poly in polygons(geom):
                src.add_room(hearth, measure(poly))
    src.homes = len(homes)
    return src


def pooled_median(sources: list[Source], room: str, key: str) -> float:
    values, weights = [], []
    for s in sources:
        v = s.rooms.get(room, {}).get(key)
        if v:
            values.append(np.asarray(v))
            weights.append(np.full(len(v), 1.0 / len(v)))
    v = np.concatenate(values)
    w = np.concatenate(weights)
    order = np.argsort(v)
    v, w = v[order], np.cumsum(w[order])
    return float(v[np.searchsorted(w, w[-1] / 2)])


def band(sources: list[Source], room: str, key: str) -> dict:
    lists = [s.rooms[room][key] for s in sources if len(s.rooms.get(room, {}).get(key, [])) >= MIN_SAMPLES]
    return {
        "low": round(min(float(np.percentile(v, LOW_PCT)) for v in lists), 2),
        "typical": round(pooled_median(sources, room, key), 2),
        "high": round(max(float(np.percentile(v, HIGH_PCT)) for v in lists), 2),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--resplan")
    ap.add_argument("--split")
    ap.add_argument("--swiss")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    sources = []
    if args.resplan:
        sources.append(load_resplan(args.resplan, args.split))
    if args.swiss:
        sources.append(load_swiss(args.swiss))
    if not sources:
        ap.error("give at least one of --resplan / --swiss")

    rooms = {}
    for room, keys in MEASURES.items():
        counts = [len(s.rooms.get(room, {}).get("areaM2", [])) for s in sources]
        if max(counts) < MIN_SAMPLES:
            continue
        rooms[room] = {"samples": sum(counts), **{key: band(sources, room, key) for key in keys}}

    table = {
        "version": 1,
        "homes": sum(s.homes for s in sources),
        "sources": [
            {"name": s.name, "license": "CC BY 4.0", "url": s.url, "homes": s.homes} for s in sources
        ],
        "rooms": rooms,
    }
    with open(args.out, "w") as f:
        json.dump(table, f, indent=2)
        f.write("\n")
    print(json.dumps(table, indent=2))


if __name__ == "__main__":
    main()
