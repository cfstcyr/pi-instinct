#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["uharfbuzz==0.57.0"]
# ///
"""Build every file in assets/. Run: uv run scripts/build-assets.py

All text is drawn as outlines. GitHub serves README images with a policy that blocks fonts
inside an SVG, so live text would fall back to a different font on each machine.

Fonts are downloaded once to ~/.cache/pi-instinct/fonts and checked against a SHA-256:
Departure Mono (SIL OFL 1.1, the pixel font of pi.dev) and Newsreader (SIL OFL 1.1).
"""

import hashlib
import struct
import urllib.request
import zipfile
import zlib
from pathlib import Path

import uharfbuzz as hb

ASSETS = Path(__file__).resolve().parent.parent / "assets"
CACHE = Path.home() / ".cache" / "pi-instinct" / "fonts"

# Pi's three logo colors, each with one meaning in every figure.
CORAL = "#F09082"  # the request: what you say
BLUE = "#4D9ABF"  # the decision: fields the model fills
YELLOW = "#F1BE58"  # the call: the tool that runs
GREEN = "#5db87a"  # the report
INK = "#161d27"  # canvas
DEEP = "#0d1116"  # wells
LINE = "#323b47"
TIDAL = "#4b607c"  # a chat model writing
TEXT = "#ebe7e4"
BODY = "#c3c5c8"
MUTED = "#8a9099"
DIM = "#6b7480"

# The mark: a typed field with one value in it. Left bracket, right bracket, value.
MARK = (
    (CORAL, "M0 0H2V1H1V4H2V5H0Z"),
    (BLUE, "M3 0H5V5H3V4H4V1H3Z"),
    (YELLOW, "M2 2H3V3H2Z"),
)

GOOGLE_FONTS = "https://raw.githubusercontent.com/google/fonts/8f0bd9221b9358fc2dca3cd8919ae95050546be7/ofl/newsreader/"
FONT_FILES = {
    "DepartureMono-Regular.otf": (
        "https://github.com/rektdeckard/departure-mono/releases/download/v1.500/DepartureMono-1.500.zip",
        "bf3e48059aeef4617ec585bdea81dcc3491c576b3e7a472f52faf40e09ee5c3a",
        "DepartureMono-1.500/DepartureMono-Regular.otf",
    ),
    "Newsreader.ttf": (
        GOOGLE_FONTS + "Newsreader%5Bopsz%2Cwght%5D.ttf",
        "8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1",
        None,
    ),
    "Newsreader-Italic.ttf": (
        GOOGLE_FONTS + "Newsreader-Italic%5Bopsz%2Cwght%5D.ttf",
        "796668611f80b64d5adf182fde3b6f29ed83b4e7cbec7b96937e84ac01364792",
        None,
    ),
}

# Glyphs that Departure Mono lacks, drawn on its 50-unit pixel grid.
PIXEL_GLYPHS = {
    "✓": "M250 300H300V350H250ZM200 250H300V300H200ZM150 200H250V250H150ZM0 150H50V200H0ZM100 150H200V200H100ZM0 100H150V150H0ZM50 50H100V100H50Z",
}


def font_file(name: str) -> Path:
    path = CACHE / name
    if path.exists():
        return path
    url, sha256, member = FONT_FILES[name]
    CACHE.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise SystemExit(f"{url}: SHA-256 does not match. The file changed upstream.")
    if member:
        download = CACHE / "download.zip"
        download.write_bytes(data)
        with zipfile.ZipFile(download) as archive:
            data = archive.read(member)
        download.unlink()
    path.write_bytes(data)
    return path


class PathPen:
    def __init__(self) -> None:
        self.d: list[str] = []

    @staticmethod
    def _p(point: tuple[float, float]) -> str:
        return f"{round(point[0])} {round(point[1])}"

    def moveTo(self, p):
        self.d.append("M" + self._p(p))

    def lineTo(self, p):
        self.d.append("L" + self._p(p))

    def qCurveTo(self, *points):
        self.d.append("Q" + " ".join(self._p(p) for p in points))

    def curveTo(self, *points):
        self.d.append("C" + " ".join(self._p(p) for p in points))

    def closePath(self):
        self.d.append("Z")

    def endPath(self):
        pass


class Style:
    """One font at one size. `key` is a letter that prefixes the ids of its glyphs."""

    def __init__(self, key: str, file: str, size: float, variations: dict[str, float] | None = None, track: float = 0):
        face = hb.Face(hb.Blob.from_file_path(str(font_file(file))))
        self.font = hb.Font(face)
        if variations:
            self.font.set_variations(variations)
        self.key = key
        self.size = size
        self.scale = size / face.upem
        self.upem = face.upem
        self.track = track / self.scale  # px between letters, kept in font units
        self.pixel = file.startswith("DepartureMono")

    def shape(self, text: str) -> list[tuple[str, int]]:
        """Returns (glyph id or custom character, advance) for each glyph."""
        buffer = hb.Buffer()
        buffer.add_str(text)
        buffer.guess_segment_properties()
        hb.shape(self.font, buffer)
        glyphs: list[tuple[str, int]] = []
        for info, position in zip(buffer.glyph_infos, buffer.glyph_positions, strict=True):
            character = text[info.cluster]
            if info.codepoint == 0:
                if not (self.pixel and character in PIXEL_GLYPHS):
                    raise SystemExit(f"No glyph for {character!r} in {text!r}")
                glyphs.append((character, 350))
            else:
                glyphs.append((str(info.codepoint), position.x_advance))
        return glyphs

    def outline(self, glyph: str) -> str:
        if not glyph.isdigit():
            return PIXEL_GLYPHS[glyph]
        pen = PathPen()
        self.font.draw_glyph_with_pen(int(glyph), pen)
        return "".join(pen.d)


CAP = Style("a", "DepartureMono-Regular.otf", 16.5, track=1.5)  # labels, upper case
MONO = Style("a", "DepartureMono-Regular.otf", 16.5)  # code and what people say
SMALL = Style("a", "DepartureMono-Regular.otf", 13.75)
WORD = Style("a", "DepartureMono-Regular.otf", 22)
TITLE = Style("b", "Newsreader.ttf", 38, {"wght": 500, "opsz": 38})
HEAD = Style("c", "Newsreader.ttf", 25, {"wght": 600, "opsz": 25})
PROSE = Style("d", "Newsreader.ttf", 19, {"wght": 400, "opsz": 19})


def number(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


class Svg:
    def __init__(self, width: int, height: int, label: str, background: str | None = INK, radius: int = 0):
        self.width, self.height, self.label = width, height, label
        self.glyphs: dict[tuple[str, str], tuple[str, str]] = {}  # (style key, glyph) -> (id, outline)
        self.body: list[str] = []
        if background:
            self.rect(0, 0, width, height, background, radius=radius)

    def rect(self, x, y, w, h, fill="none", stroke=None, radius=0):
        extra = f' rx="{radius}"' if radius else ""
        if stroke:
            extra += f' stroke="{stroke}" stroke-width="2"'
        self.body.append(f'<rect x="{number(x)}" y="{number(y)}" width="{number(w)}" height="{number(h)}" fill="{fill}"{extra}/>')

    def rule(self, x1, y1, x2, y2, stroke=LINE):
        self.body.append(f'<path d="M{number(x1)} {number(y1)}L{number(x2)} {number(y2)}" stroke="{stroke}" stroke-width="2"/>')

    def arrow(self, x1, y1, x2, y2):
        """A straight connector that ends in a block arrow head."""
        self.rule(x1, y1, x2, y2, MUTED)
        if y1 == y2:
            self.body.append(f'<path d="M{number(x2 - 8)} {number(y2 - 7)}L{number(x2 + 2)} {number(y2)}L{number(x2 - 8)} {number(y2 + 7)}Z" fill="{MUTED}"/>')
        else:
            self.body.append(f'<path d="M{number(x2 - 7)} {number(y2 - 8)}L{number(x2)} {number(y2 + 2)}L{number(x2 + 7)} {number(y2 - 8)}Z" fill="{MUTED}"/>')

    def mark(self, x, y, unit, fill=None):
        shapes = "".join(f'<path d="{d}" fill="{fill or color}"/>' for color, d in MARK)
        self.body.append(f'<g transform="translate({number(x)} {number(y)}) scale({number(unit)})">{shapes}</g>')

    def measure(self, text: str, style: Style) -> float:
        glyphs = style.shape(text)
        return (sum(advance for _, advance in glyphs) + style.track * (len(glyphs) - 1)) * style.scale

    def text(self, x, y, text: str, style: Style, fill=TEXT, anchor="start") -> float:
        """Draws one run of text on the baseline `y`. Returns the x where it ends."""
        width = self.measure(text, style)
        if anchor == "end":
            x -= width
        elif anchor == "middle":
            x -= width / 2
        uses, pen = [], 0.0
        for glyph, advance in style.shape(text):
            key = (style.key, glyph)
            if key not in self.glyphs:
                self.glyphs[key] = (f"{style.key}{len(self.glyphs)}", style.outline(glyph))
            glyph_id, outline = self.glyphs[key]
            if outline:  # a space has none
                uses.append(f'<use href="#{glyph_id}" x="{number(pen)}"/>' if pen else f'<use href="#{glyph_id}"/>')
            pen += advance + style.track
        self.body.append(f'<g transform="translate({number(x)} {number(y)}) scale({style.scale:.5f} -{style.scale:.5f})" fill="{fill}">{"".join(uses)}</g>')
        return x + width

    def runs(self, x, y, parts: list[tuple[str, str]], style: Style) -> float:
        """Draws runs of different colors one after the other."""
        for text, fill in parts:
            x = self.text(x, y, text, style, fill) + style.track * style.scale
        return x

    def save(self, name: str) -> None:
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.width}" height="{self.height}" '
            f'viewBox="0 0 {self.width} {self.height}" role="img" aria-label="{self.label}">'
            f"<title>{self.label}</title>"
        )
        if self.glyphs:
            svg += "<defs>" + "".join(f'<path id="{i}" d="{d}"/>' for i, d in self.glyphs.values() if d) + "</defs>"
        (ASSETS / name).write_text(svg + "\n" + "\n".join(self.body) + "\n</svg>\n")


def header(svg: Svg, figure: str, title: str, subtitle: str | None = None) -> None:
    svg.text(60, 62, figure, CAP, MUTED)
    end = svg.text(svg.width - 60, 62, "instinct", WORD, TEXT, anchor="end")
    svg.mark(end - svg.measure("instinct", WORD) - 36, 40, 5)
    svg.text(60, 114, title, TITLE)
    if subtitle:
        svg.text(60, 146, subtitle, PROSE, BODY)


def card(svg: Svg, x, y, w, h, label: str, color: str, stroke: str = LINE) -> None:
    svg.rect(x, y, w, h, "none", stroke)
    svg.text(x + 24, y + 38, label, CAP, color)


def banner() -> None:
    svg = Svg(1280, 400, "instinct: Pi, without the chat.")
    svg.mark(84, 96, 42)
    x = 350
    svg.text(x, 102, "A PROVIDER FOR PI · NO CHAT MODEL", CAP, MUTED)
    svg.text(x - 10, 206, "instinct", Style("a", "DepartureMono-Regular.otf", 110))
    svg.text(x, 256, "Pi, without the chat.", Style("e", "Newsreader-Italic.ttf", 36, {"wght": 400, "opsz": 36}), BODY)
    large = Style("a", "DepartureMono-Regular.otf", 22)
    svg.runs(x, 306, [('"lights off in the bedroom"', CORAL), (" → ", MUTED), ("lights(room: bedroom, on: false)", YELLOW)], large)
    svg.save("banner.svg")


def how_it_works() -> None:
    svg = Svg(1280, 704, "How instinct works")
    header(svg, "FIG. 01 | HOW IT WORKS", "One request in, one tool call out.", "The model only fills typed fields. It never writes text.")

    card(svg, 60, 180, 300, 214, "1 · REQUEST", CORAL)
    svg.text(84, 258, "You say", HEAD)
    svg.rect(84, 278, 252, 92, DEEP)
    svg.text(102, 315, '"turn the living', MONO, CORAL)
    svg.text(102, 343, ' room down to 20"', MONO, CORAL)

    card(svg, 400, 180, 480, 464, "2 · EXTRACTION · CLAIRIC · ~0.4 s", BLUE, BLUE)
    svg.text(424, 258, "Your tools become typed fields", HEAD)
    svg.text(424, 298, "FIELD", CAP, MUTED)
    svg.text(624, 298, "ANSWER", CAP, MUTED)
    svg.text(856, 298, "CONF.", CAP, MUTED, anchor="end")
    svg.rule(424, 312, 856, 312)
    rows = [
        ("tool", "speaker", "0.99"),
        ("speaker.speaker", "living-room", "0.99"),
        ("speaker.action", "volume", "0.97"),
        ("speaker.level", "20", "0.99"),
        ("lights.room", None, None),
        ("routine.name", None, None),
    ]
    for index, (field, answer, confidence) in enumerate(rows):
        y = 346 + 34 * index
        if answer is None:
            svg.text(424, y, field, MONO, DIM)
            svg.text(624, y, "[ ]", MONO, DIM)
            continue
        svg.text(424, y, field, MONO, TEXT if field == "tool" else BODY)
        svg.runs(624, y, [("[", BLUE), (answer, TEXT), ("]", BLUE)], MONO)
        svg.text(856, y, confidence, MONO, BODY, anchor="end")
    svg.rule(424, 534, 856, 534)
    svg.text(424, 562, "enum → enum, boolean → boolean, number → number", SMALL, MUTED)
    svg.text(424, 596, "Unsure, or an argument is missing?", PROSE, BODY)
    svg.text(424, 622, "It asks, and runs nothing.", PROSE, BODY)

    card(svg, 920, 180, 300, 214, "3 · TOOL CALL", YELLOW)
    svg.text(944, 258, "Pi runs it", HEAD)
    svg.rect(944, 278, 252, 92, DEEP)
    svg.text(962, 315, "speaker(living-room,", MONO, YELLOW)
    svg.text(962, 343, "  volume, 20)", MONO, YELLOW)

    card(svg, 920, 430, 300, 214, "4 · REPORT", GREEN)
    svg.text(944, 508, "One line back", HEAD)
    svg.rect(944, 528, 252, 56, DEEP)
    svg.text(962, 562, "✓ speaker: ok", MONO, GREEN)
    svg.text(944, 618, "No second model call.", PROSE, BODY)

    card(svg, 60, 430, 300, 214, "COLORS", MUTED)
    for index, (fill, meaning) in enumerate([(CORAL, "the request"), (BLUE, "the decision"), (YELLOW, "the tool call"), (GREEN, "the report")]):
        svg.rect(84, 493 + 34 * index, 14, 14, fill)
        svg.text(110, 506 + 34 * index, meaning, PROSE, BODY)

    svg.arrow(364, 287, 394, 287)
    svg.arrow(884, 287, 914, 287)
    svg.arrow(1070, 398, 1070, 424)
    svg.text(60, 680, "Pi's permission rules and tool_call handlers apply to every call, as with any model.", PROSE, MUTED)
    svg.save("how-it-works.svg")


def compare() -> None:
    svg = Svg(1280, 416, "Chat model compared with instinct")
    header(svg, "FIG. 02 | CHAT MODEL VS. INSTINCT", "The same command, “lights off”")

    def bar(x, y, w, fill, text=None, color=TEXT):
        svg.rect(x, y, w, 40, fill)
        if text:
            svg.text(x + 16, y + 26, text, MONO, color)

    svg.text(60, 180, "Chat model", PROSE, BODY)
    bar(240, 154, 400, TIDAL, "thinks, writes a tool call")
    bar(648, 154, 130, YELLOW, "tool", INK)
    bar(786, 154, 434, TIDAL, "reads the result, writes a reply")

    svg.text(60, 244, "instinct", WORD)
    bar(240, 216, 70, BLUE)
    bar(318, 216, 130, YELLOW, "tool", INK)
    bar(456, 216, 24, GREEN)

    x = 240
    for fill, text in [(TIDAL, "model writes"), (BLUE, "0.4 s decision"), (YELLOW, "your tool runs"), (GREEN, "fixed report, no model")]:
        svg.rect(x, 290, 14, 14, fill)
        x = svg.text(x + 24, 303, text, PROSE, BODY) + 36

    svg.text(60, 356, "Best for closed choices: lights, speakers, scenes, routines. Not for questions or open-ended tasks.", PROSE, BODY)
    svg.text(60, 384, "Bar lengths are illustrative.", PROSE, DIM)
    svg.save("compare.svg")


def multi() -> None:
    svg = Svg(1280, 672, "Several commands in one message")
    header(
        svg,
        "FIG. 03 | SEVERAL COMMANDS",
        "Several commands in one message",
        "Code cuts the message. The model reads each part with the full message around it.",
    )

    card(svg, 60, 180, 1160, 82, "MESSAGE", CORAL)
    svg.runs(
        84,
        246,
        [
            ('"turn off the living room', CORAL),
            (", ", MUTED),
            ("set the bedroom lights to 20%", CORAL),
            (" and ", MUTED),
            ('play the sleep music"', CORAL),
        ],
        MONO,
    )

    parts = [
        (60, '"turn off the living room"', "lights(living-room, off)"),
        (455, '"set the bedroom lights to 20%"', "lights(bedroom, on, 20)"),
        (850, '"play the sleep music"', "routine(sleep)"),
    ]
    for index, (x, said, call) in enumerate(parts):
        svg.arrow(x + 185, 266, x + 185, 290)
        card(svg, x, 296, 370, 156, f"PART {index + 1}", BLUE, BLUE)
        svg.text(x + 24, 364, said, MONO, CORAL)
        svg.rect(x + 24, 382, 322, 48, DEEP)
        svg.text(x + 40, 412, call, MONO, YELLOW)
    svg.text(
        60,
        486,
        "Planned in parallel (~0.7 s). An empty required argument gets one more, tool-specific pass; still empty means it asks.",
        PROSE,
        BODY,
    )

    card(svg, 60, 510, 560, 138, "RETRY ONCE · ORDER", GREEN)
    svg.text(84, 580, "A call whose tool reports a failure runs once more.", PROSE, BODY)
    svg.text(84, 604, "Parts joined by “then” run one after the other; a step", PROSE, BODY)
    svg.text(84, 628, "that still fails skips the steps after it.", PROSE, BODY)

    card(svg, 660, 510, 560, 138, "FOLLOW-UP", CORAL)
    svg.text(684, 578, '"and the kitchen too"', MONO, CORAL)
    svg.rect(684, 594, 512, 40, DEEP)
    svg.text(700, 620, "lights(kitchen, on, 20)", MONO, YELLOW)
    svg.text(1180, 620, "← reuses the last call", SMALL, MUTED, anchor="end")
    svg.save("multi.svg")


def favicon() -> None:
    svg = Svg(64, 64, "instinct", radius=8)
    svg.mark(12, 12, 8)
    svg.save("favicon.svg")

    # The same picture as a 256 px PNG, without an SVG renderer: every edge of the mark is on a pixel.
    size, radius, unit, margin = 256, 32, 32, 48

    def rgb(color: str) -> tuple[int, int, int]:
        return tuple(int(color[i : i + 2], 16) for i in (1, 3, 5))

    cells = {}
    for row, line in enumerate(["CC.BB", "C...B", "C.Y.B", "C...B", "CC.BB"]):
        for column, letter in enumerate(line):
            if letter != ".":
                cells[(column, row)] = rgb({"C": CORAL, "B": BLUE, "Y": YELLOW}[letter])

    def coverage(x: int, y: int) -> float:
        """Share of the pixel that is inside the rounded square, from 4x4 samples."""
        inside = 0
        for sub_y in range(4):
            for sub_x in range(4):
                px, py = x + (sub_x + 0.5) / 4, y + (sub_y + 0.5) / 4
                cx = min(max(px, radius), size - radius)
                cy = min(max(py, radius), size - radius)
                inside += (px - cx) ** 2 + (py - cy) ** 2 <= radius**2
        return inside / 16

    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            cell = ((x - margin) // unit, (y - margin) // unit)
            raw.extend((*cells.get(cell, rgb(INK)), round(255 * coverage(x, y))))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    (ASSETS / "favicon.png").write_bytes(png)


if __name__ == "__main__":
    for build in (banner, how_it_works, compare, multi, favicon):
        build()
    for file in sorted(ASSETS.iterdir()):
        print(f"{file.stat().st_size:>7}  assets/{file.name}")
