#!/usr/bin/env python3
"""Zero-dependency deterministic Excalidraw-style whiteboard SVG builder.

Produces warm-paper whiteboard SVGs with double-pass sketchy Bezier outlines,
45-degree hachure shading, open V hand-drawn arrows, and clean CJK legibility.
"""

import math
import random
from xml.sax.saxutils import escape

FONT_HAND = (
    "'Virgil', 'Xiaolai SC', 'Kaiti SC', 'STKaiti', "
    "'PingFang SC', 'Noto Sans CJK SC', 'Noto Sans SC', sans-serif"
)
FONT_MONO = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"


class ExcalidrawCanvas:
    def __init__(self, width: int, height: int, aria_label: str = "", seed: int = 42):
        self.width = width
        self.height = height
        self.aria_label = aria_label
        self.rng = random.Random(seed)
        self.elements: list[str] = []

    def _j(self, mag: float) -> float:
        return self.rng.uniform(-mag, mag)

    def line(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        stroke: str = "#1e1e1c",
        width: float = 1.5,
        rough: float = 1.2,
        dashed: str = "",
        passes: int = 2,
    ) -> None:
        dist = math.hypot(x2 - x1, y2 - y1)
        bow = min(3.2, dist * 0.012) * rough
        dash_attr = f' stroke-dasharray="{dashed}"' if dashed else ""
        actual_passes = 1 if dashed else passes
        for p in range(actual_passes):
            sw = width if p == 0 else max(0.9, width * 0.78)
            op = "0.95" if p == 0 else "0.62"
            ox1, oy1 = x1 + self._j(rough * 0.9), y1 + self._j(rough * 0.9)
            ox2, oy2 = x2 + self._j(rough * 0.9), y2 + self._j(rough * 0.9)
            mx = (ox1 + ox2) / 2 + self._j(bow)
            my = (oy1 + oy2) / 2 + self._j(bow)
            d = f"M {ox1:.1f} {oy1:.1f} Q {mx:.1f} {my:.1f} {ox2:.1f} {oy2:.1f}"
            self.elements.append(
                f'<path d="{d}" fill="none" stroke="{stroke}" stroke-width="{sw:.2f}" '
                f'stroke-linecap="round" stroke-linejoin="round" opacity="{op}"{dash_attr} />'
            )

    def hachure_rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        color: str,
        gap: float = 8.5,
        stroke_width: float = 2.0,
        opacity: float = 0.72,
    ) -> None:
        """Excalidraw signature 45-degree diagonal hachure fill clipped cleanly to a box."""
        pad = 3.0
        x0, y0, x1, y1 = x + pad, y + pad, x + w - pad, y + h - pad
        if x1 <= x0 or y1 <= y0:
            return
        # Line family: u - v = c (45-deg slopes going up-right)
        c_min = (x0 - x0) + (y0 - y0)
        span = (x1 - x0) + (y1 - y0)
        pos = gap * 0.5
        lines = []
        while pos < span:
            # Intersect (X - x0) + (Y - y0) = pos with [x0, x1] x [y0, y1]
            # Start at bottom-left-most point, end at top-right-most
            sx = x0 + max(0.0, pos - (y1 - y0))
            sy = y0 + min(y1 - y0, pos)
            ex = x0 + min(x1 - x0, pos)
            ey = y0 + max(0.0, pos - (x1 - x0))
            if math.hypot(ex - sx, ey - sy) > 2.5:
                mx = (sx + ex) / 2 + self._j(0.9)
                my = (sy + ey) / 2 + self._j(0.9)
                lines.append(
                    f"M {sx + self._j(0.7):.1f} {sy + self._j(0.7):.1f} "
                    f"Q {mx:.1f} {my:.1f} "
                    f"{ex + self._j(0.7):.1f} {ey + self._j(0.7):.1f}"
                )
            pos += gap
        if lines:
            d = " ".join(lines)
            self.elements.append(
                f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{stroke_width:.2f}" '
                f'stroke-linecap="round" opacity="{opacity:.2f}" />'
            )

    def rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        stroke: str = "#1e1e1c",
        fill: str = "#fcfbf7",
        hachure: str = "",
        width: float = 1.5,
        rough: float = 1.15,
        dashed: str = "",
        rx: float = 7.0,
    ) -> None:
        if fill and fill != "none":
            self.elements.append(
                f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
                f'rx="{rx:.1f}" fill="{fill}" stroke="none" />'
            )
        if hachure:
            self.hachure_rect(x, y, w, h, hachure)
        # Draw 4 sketchy sides with slightly rounded feel
        r = min(rx * 0.55, 4.0)
        self.line(x + r, y, x + w - r, y, stroke, width, rough, dashed)
        self.line(x + w, y + r, x + w, y + h - r, stroke, width, rough, dashed)
        self.line(x + w - r, y + h, x + r, y + h, stroke, width, rough, dashed)
        self.line(x, y + h - r, x, y + r, stroke, width, rough, dashed)

    def arrow(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        stroke: str = "#1e1e1c",
        width: float = 1.5,
        curve: float = 0.0,
        dashed: str = "",
        head_len: float = 9.0,
    ) -> None:
        """Curved sketchy arrow with open 2-stroke Excalidraw V arrowhead."""
        mx = (x1 + x2) / 2
        my = (y1 + y2) / 2
        dx, dy = x2 - x1, y2 - y1
        dist = max(1.0, math.hypot(dx, dy))
        nx, ny = -dy / dist, dx / dist
        cx = mx + nx * curve + self._j(1.0)
        cy = my + ny * curve + self._j(1.0)

        dash_attr = f' stroke-dasharray="{dashed}"' if dashed else ""
        d = f"M {x1:.1f} {y1:.1f} Q {cx:.1f} {cy:.1f} {x2:.1f} {y2:.1f}"
        self.elements.append(
            f'<path d="{d}" fill="none" stroke="{stroke}" stroke-width="{width:.2f}" '
            f'stroke-linecap="round"{dash_attr} />'
        )
        if not dashed:
            d2 = (
                f"M {x1 + self._j(0.7):.1f} {y1 + self._j(0.7):.1f} "
                f"Q {cx + self._j(0.9):.1f} {cy + self._j(0.9):.1f} "
                f"{x2 + self._j(0.6):.1f} {y2 + self._j(0.6):.1f}"
            )
            self.elements.append(
                f'<path d="{d2}" fill="none" stroke="{stroke}" stroke-width="{width * 0.72:.2f}" '
                f'stroke-linecap="round" opacity="0.58" />'
            )

        # Tangent at end of quadratic Bezier is along (x2 - cx, y2 - cy)
        angle = math.atan2(y2 - cy, x2 - cx)
        spread = 0.46
        ax1 = x2 - head_len * math.cos(angle - spread)
        ay1 = y2 - head_len * math.sin(angle - spread)
        ax2 = x2 - head_len * math.cos(angle + spread)
        ay2 = y2 - head_len * math.sin(angle + spread)
        self.line(x2, y2, ax1, ay1, stroke, width, rough=0.45, passes=1)
        self.line(x2, y2, ax2, ay2, stroke, width, rough=0.45, passes=1)

    def wave(
        self,
        x1: float,
        x2: float,
        y: float,
        amp: float = 3.5,
        step: float = 18.0,
        stroke: str = "#3b6ea5",
        width: float = 1.4,
    ) -> None:
        pts = [f"M {x1:.1f} {y:.1f}"]
        x = x1
        sign = 1
        while x < x2 - 2:
            nx = min(x2, x + step)
            cx = (x + nx) / 2
            cy = y + sign * amp + self._j(0.6)
            pts.append(f"Q {cx:.1f} {cy:.1f} {nx:.1f} {y + self._j(0.5):.1f}")
            x = nx
            sign *= -1
        self.elements.append(
            f'<path d="{" ".join(pts)}" fill="none" stroke="{stroke}" '
            f'stroke-width="{width:.2f}" stroke-linecap="round" />'
        )

    def text(
        self,
        x: float,
        y: float,
        content: str,
        size: float = 13.0,
        fill: str = "#1e1e1c",
        anchor: str = "middle",
        weight: str = "500",
        mono: bool = False,
        rotate: float = 0.0,
    ) -> None:
        font = FONT_MONO if mono else FONT_HAND
        tf = f' transform="rotate({rotate:.1f} {x:.1f} {y:.1f})"' if rotate else ""
        self.elements.append(
            f'<text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}" fill="{fill}" '
            f'font-size="{size:.1f}" font-weight="{weight}" font-family="{font}"{tf}>'
            f"{escape(content)}</text>"
        )

    def render(self) -> str:
        header = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.width} {self.height}" '
            f'width="{self.width}" height="{self.height}" role="img" '
            f'aria-label="{escape(self.aria_label)}">\n'
            f"  <defs>\n"
            f'    <pattern id="dot-grid" width="22" height="22" patternUnits="userSpaceOnUse">\n'
            f'      <circle cx="11" cy="11" r="0.85" fill="#dfd9cb" />\n'
            f"    </pattern>\n"
            f"  </defs>\n"
            f'  <rect x="0" y="0" width="{self.width}" height="{self.height}" rx="10" fill="#f8f6ef" />\n'
            f'  <rect x="0" y="0" width="{self.width}" height="{self.height}" rx="10" fill="url(#dot-grid)" opacity="0.65" />\n'
            f'  <rect x="0.75" y="0.75" width="{self.width - 1.5}" height="{self.height - 1.5}" rx="9.5" fill="none" stroke="#e5dfd2" stroke-width="1" />\n'
        )
        body = "\n".join(f"  {el}" for el in self.elements)
        return f"{header}{body}\n</svg>\n"
