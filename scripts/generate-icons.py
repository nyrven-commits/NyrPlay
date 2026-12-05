"""Generate NyrPlay desktop icons with the Python standard library.

Run from the project root: python scripts/generate-icons.py
The geometry mirrors src/assets/nyrplay-mark.svg.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

SIZE = 1024
ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "src-tauri" / "icons"


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(round(a[index] + (b[index] - a[index]) * t) for index in range(3))


def segment_distance(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        return math.hypot(px - x1, py - y1)
    t = clamp(((px - x1) * dx + (py - y1) * dy) / length_sq)
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def circle_coverage(px: float, py: float, cx: float, cy: float, radius: float, feather: float = 1.0) -> float:
    distance = math.hypot(px - cx, py - cy)
    return clamp((radius + feather * 0.5 - distance) / feather)


def stroke_coverage(px: float, py: float, segments, width: float) -> float:
    return clamp(0.5 + width * 0.5 - min(segment_distance(px, py, *segment) for segment in segments))


def rounded_mask(px: float, py: float, width: float, height: float, radius: float) -> float:
    cx = min(max(px, radius), width - radius)
    cy = min(max(py, radius), height - radius)
    distance = math.hypot(px - cx, py - cy)
    return clamp(0.5 + radius - distance)


def render(size: int) -> bytearray:
    pixels = bytearray(size * size * 4)
    top = (139, 92, 246)
    bottom = (46, 16, 101)
    glow = (245, 243, 255)
    dark = (11, 7, 20)
    ny_top = (245, 243, 255)
    ny_bottom = (196, 181, 253)

    n_segments = [
        (336.0, 704.0, 336.0, 320.0),
        (336.0, 320.0, 688.0, 704.0),
        (688.0, 704.0, 688.0, 320.0),
    ]
    bar_segments = [
        (292.0, 436.0, 292.0, 492.0),
        (340.0, 404.0, 340.0, 524.0),
        (388.0, 460.0, 388.0, 500.0),
        (676.0, 460.0, 676.0, 500.0),
        (724.0, 404.0, 724.0, 524.0),
        (772.0, 436.0, 772.0, 492.0),
    ]

    for y in range(size):
        for x in range(size):
            px, py = x + 0.5, y + 0.5
            t = (px + py) / (2 * size)
            red, green, blue = mix(top, bottom, t)

            glow_alpha = circle_coverage(px, py, 392.0, 122.0, 150.0) * 0.10
            red = round(red + (glow[0] - red) * glow_alpha)
            green = round(green + (glow[1] - green) * glow_alpha)
            blue = round(blue + (glow[2] - blue) * glow_alpha)

            dark_alpha = circle_coverage(px, py, 96.0, 432.0, 190.0) * 0.22
            red = round(red + (dark[0] - red) * dark_alpha)
            green = round(green + (dark[1] - green) * dark_alpha)
            blue = round(blue + (dark[2] - blue) * dark_alpha)

            n_alpha = stroke_coverage(px, py, n_segments, 92.0)
            if n_alpha > 0:
                n_color = mix(ny_top, ny_bottom, clamp((py - 320.0) / 384.0))
                red = round(red + (n_color[0] - red) * n_alpha)
                green = round(green + (n_color[1] - green) * n_alpha)
                blue = round(blue + (n_color[2] - blue) * n_alpha)

            line_alpha = stroke_coverage(px, py, [(240.0, 772.0, 784.0, 772.0)], 20.0) * 0.35
            if line_alpha > 0:
                red = round(red + (245 - red) * line_alpha)
                green = round(green + (243 - green) * line_alpha)
                blue = round(blue + (255 - blue) * line_alpha)

            bar_alpha = stroke_coverage(px, py, bar_segments, 18.0)
            if bar_alpha > 0:
                red = round(red + (196 - red) * bar_alpha)
                green = round(green + (181 - green) * bar_alpha)
                blue = round(blue + (253 - blue) * bar_alpha)

            alpha = rounded_mask(px, py, size, size, size * 0.25)
            offset = (y * size + x) * 4
            pixels[offset] = red
            pixels[offset + 1] = green
            pixels[offset + 2] = blue
            pixels[offset + 3] = round(alpha * 255)
    return pixels


def downsample(pixels: bytearray, size: int) -> bytearray:
    half = size // 2
    output = bytearray(half * half * 4)
    for y in range(half):
        for x in range(half):
            totals = [0, 0, 0, 0]
            for dy in (0, 1):
                for dx in (0, 1):
                    offset = (((y * 2 + dy) * size) + (x * 2 + dx)) * 4
                    for channel in range(4):
                        totals[channel] += pixels[offset + channel]
            target = (y * half + x) * 4
            for channel in range(4):
                output[target + channel] = totals[channel] // 4
    return output


def png_bytes(pixels: bytearray, size: int) -> bytes:
    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")


def ico_bytes(images: list[tuple[int, bytes]]) -> bytes:
    count = len(images)
    header = struct.pack("<HHH", 0, 1, count)
    entries = bytearray()
    payload = bytearray()
    offset = 6 + 16 * count
    for size, data in images:
        dimension = 0 if size >= 256 else size
        entries.extend(
            struct.pack("<BBBBHHII", dimension, dimension, 0, 0, 1, 32, len(data), offset + len(payload))
        )
        payload.extend(data)
    return header + bytes(entries) + bytes(payload)


def icns_bytes(images: list[tuple[bytes, bytes]]) -> bytes:
    body = bytearray()
    for kind, data in images:
        body.extend(kind + struct.pack(">I", len(data) + 8) + data)
    return b"icns" + struct.pack(">I", len(body) + 8) + bytes(body)


def main() -> None:
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    layers = {SIZE: render(SIZE)}
    while min(layers) > 16:
        current = min(layers)
        layers[current // 2] = downsample(layers[current], current)

    encoded = {size: png_bytes(pixels, size) for size, pixels in layers.items()}
    for size, name in [(1024, "icon.png"), (256, "128x128@2x.png"), (128, "128x128.png"), (32, "32x32.png")]:
        (ICON_DIR / name).write_bytes(encoded[size])

    (ICON_DIR / "icon.ico").write_bytes(ico_bytes([(size, encoded[size]) for size in (16, 32, 64, 128, 256)]))
    (ICON_DIR / "icon.icns").write_bytes(
        icns_bytes(
            [
                (b"icp4", encoded[16]),
                (b"icp5", encoded[32]),
                (b"icp6", encoded[64]),
                (b"ic07", encoded[128]),
                (b"ic08", encoded[256]),
                (b"ic09", encoded[512]),
                (b"ic10", encoded[1024]),
            ]
        )
    )
    print(f"Wrote icons to {ICON_DIR}")


if __name__ == "__main__":
    main()
