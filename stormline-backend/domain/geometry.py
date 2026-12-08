"""Polyline simplification for display (Ramer-Douglas-Peucker).

Pure module. Distances are planar in degrees with longitude scaled by cos(latitude),
which is accurate enough for a tolerance of a few tens of metres.
"""

from __future__ import annotations

import math
from collections.abc import Sequence

from domain.sampling import LonLat

DISPLAY_TOLERANCE_DEG = 0.0002  # about 20 m of latitude


def _offset(point: LonLat, a: LonLat, b: LonLat, kx: float) -> float:
    """Distance from point to the segment a-b, in latitude degrees."""
    ax, ay, bx, by = a[0] * kx, a[1], b[0] * kx, b[1]
    px, py = point[0] * kx, point[1]
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    t = 0.0 if length_sq == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length_sq))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def simplify(coords: Sequence[LonLat], tolerance_deg: float = DISPLAY_TOLERANCE_DEG) -> list[int]:
    """Indices of the vertices to keep (first and last always kept), in order."""
    if len(coords) < 3:
        return list(range(len(coords)))
    kx = math.cos(math.radians(sum(lat for _, lat in coords) / len(coords)))
    keep = {0, len(coords) - 1}
    stack = [(0, len(coords) - 1)]
    while stack:
        first, last = stack.pop()
        worst, worst_i = 0.0, -1
        for i in range(first + 1, last):
            distance = _offset(coords[i], coords[first], coords[last], kx)
            if distance > worst:
                worst, worst_i = distance, i
        if worst > tolerance_deg:
            keep.add(worst_i)
            stack += [(first, worst_i), (worst_i, last)]
    return sorted(keep)
