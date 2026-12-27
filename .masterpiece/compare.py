"""Compare two captures side by side and summarize what changed.

mp.py compare LEFT RIGHT [--out PATH]

LEFT and RIGHT are either two PNG files, two look JSON report files, or two
capture names stored in .masterpiece/state/look/<name>.json.
Needs no packages and runs on Python 3.9 or later.
"""

import argparse
import json
import struct
import sys
import zlib
from pathlib import Path

HOME = Path(__file__).resolve().parent
LOOK_DIR = HOME / "state" / "look"
COMPARE_DIR = HOME / "state" / "compare"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DIVIDER_WIDTH = 8
MAX_STITCH_HEIGHT = 2400
PIXEL_TOLERANCE = 8


class CompareError(Exception):
    pass


def _paeth(a, b, c):
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _unfilter_scanlines(raw, height, stride, bpp):
    out = bytearray(height * stride)
    prev = bytes(stride)
    pos = 0
    for y in range(height):
        if pos >= len(raw):
            raise CompareError("PNG image data is truncated.")
        ftype = raw[pos]
        pos += 1
        row_end = pos + stride
        if row_end > len(raw):
            raise CompareError("PNG scanline is truncated.")
        src = raw[pos:row_end]
        pos = row_end
        out_off = y * stride
        if ftype == 0:
            row = bytearray(src)
        elif ftype == 1:
            row = bytearray(stride)
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (src[i] + left) & 0xFF
        elif ftype == 2:
            row = bytearray((src[i] + prev[i]) & 0xFF for i in range(stride))
        elif ftype == 3:
            row = bytearray(stride)
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                up = prev[i]
                row[i] = (src[i] + ((left + up) >> 1)) & 0xFF
        elif ftype == 4:
            row = bytearray(stride)
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                up = prev[i]
                up_left = prev[i - bpp] if i >= bpp else 0
                row[i] = (src[i] + _paeth(left, up, up_left)) & 0xFF
        else:
            raise CompareError(f"Unsupported PNG filter type: {ftype}.")
        out[out_off : out_off + stride] = row
        prev = out[out_off : out_off + stride]
    return out


def read_png(path):
    """Read an 8-bit non-interlaced PNG into (width, height, rgba_bytes)."""
    path = Path(path)
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise CompareError(f"Cannot read {path}: {exc}") from None
    if len(data) < 8 or data[:8] != PNG_SIGNATURE:
        raise CompareError(f"{path} is not a valid PNG file.")
    offset = 8
    width = height = bit_depth = color_type = compression = filter_method = interlace = None
    palette = b""
    trns = b""
    idat_parts = []
    saw_iend = False
    while offset < len(data):
        if offset + 8 > len(data):
            raise CompareError(f"{path} has a truncated chunk header.")
        length, ctype = struct.unpack(">I4s", data[offset : offset + 8])
        offset += 8
        chunk_end = offset + length
        if chunk_end + 4 > len(data):
            raise CompareError(f"{path} has a truncated chunk: {ctype!r}.")
        chunk = data[offset:chunk_end]
        offset = chunk_end + 4
        if ctype == b"IHDR":
            if length != 13:
                raise CompareError(f"{path} has an invalid IHDR chunk.")
            width, height, bit_depth, color_type, compression, filter_method, interlace = struct.unpack(
                ">IIBBBBB", chunk
            )
        elif ctype == b"PLTE":
            palette = chunk
        elif ctype == b"tRNS":
            trns = chunk
        elif ctype == b"IDAT":
            idat_parts.append(chunk)
        elif ctype == b"IEND":
            saw_iend = True
            break
    if width is None or not saw_iend or not idat_parts:
        raise CompareError(f"{path} is missing required PNG chunks.")
    if width <= 0 or height <= 0:
        raise CompareError(f"{path} has invalid image dimensions ({width}x{height}).")
    if bit_depth != 8:
        raise CompareError(f"{path} uses {bit_depth}-bit channels. Only 8-bit PNGs are supported.")
    if compression != 0 or filter_method != 0:
        raise CompareError(f"{path} uses unsupported PNG compression or filter method.")
    if interlace != 0:
        raise CompareError(f"{path} is interlaced. Only non-interlaced PNGs are supported.")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(color_type)
    if channels is None:
        raise CompareError(f"{path} uses unsupported PNG color type: {color_type}.")
    if color_type == 3 and (not palette or len(palette) % 3 != 0):
        raise CompareError(f"{path} is an indexed PNG with an invalid palette.")
    try:
        raw = zlib.decompress(b"".join(idat_parts))
    except zlib.error as exc:
        raise CompareError(f"{path} has invalid compressed image data: {exc}") from None
    stride = width * channels
    expected = height * (1 + stride)
    if len(raw) < expected:
        raise CompareError(f"{path} image data is shorter than expected.")
    decoded = _unfilter_scanlines(raw, height, stride, channels)
    if color_type == 6:
        return width, height, bytes(decoded)
    rgba = bytearray(width * height * 4)
    if color_type == 2:
        rgba[3::4] = b"\xff" * (width * height)
        rgba[0::4] = decoded[0::3]
        rgba[1::4] = decoded[1::3]
        rgba[2::4] = decoded[2::3]
    elif color_type == 0:
        rgba[0::4] = decoded
        rgba[1::4] = decoded
        rgba[2::4] = decoded
        rgba[3::4] = b"\xff" * (width * height)
    elif color_type == 4:
        gray = decoded[0::2]
        alpha = decoded[1::2]
        rgba[0::4] = gray
        rgba[1::4] = gray
        rgba[2::4] = gray
        rgba[3::4] = alpha
    elif color_type == 3:
        count = len(palette) // 3
        table = [
            (
                palette[i * 3],
                palette[i * 3 + 1],
                palette[i * 3 + 2],
                trns[i] if i < len(trns) else 255,
            )
            for i in range(count)
        ]
        out_i = 0
        for idx in decoded:
            if idx >= count:
                raise CompareError(f"{path} has a palette index out of range.")
            r, g, b, a = table[idx]
            rgba[out_i] = r
            rgba[out_i + 1] = g
            rgba[out_i + 2] = b
            rgba[out_i + 3] = a
            out_i += 4
    return width, height, bytes(rgba)


def _chunk(ctype, payload):
    crc = zlib.crc32(ctype)
    crc = zlib.crc32(payload, crc) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)


def write_png(path, width, height, rgba_bytes):
    """Write an 8-bit RGBA PNG file."""
    path = Path(path)
    stride = width * 4
    if len(rgba_bytes) != height * stride:
        raise CompareError("RGBA buffer size does not match image dimensions.")
    raw = bytearray(height * (1 + stride))
    dst = 0
    src = 0
    for _ in range(height):
        raw[dst] = 0
        raw[dst + 1 : dst + 1 + stride] = rgba_bytes[src : src + stride]
        dst += 1 + stride
        src += stride
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(PNG_SIGNATURE + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b""))


def diff_percent(w1, h1, b1, w2, h2, b2, tolerance=PIXEL_TOLERANCE):
    """Percentage of pixels that differ over the bounding box max(w1, w2) x max(h1, h2)."""
    bw = max(w1, w2)
    bh = max(h1, h2)
    total = bw * bh
    if total == 0:
        return 0.0
    common_w = min(w1, w2)
    common_h = min(h1, h2)
    same = 0
    if w1 == w2 and h1 == h2 and b1 == b2:
        return 0.0
    s1 = w1 * 4
    s2 = w2 * 4
    for y in range(common_h):
        o1 = y * s1
        o2 = y * s2
        if b1[o1 : o1 + common_w * 4] == b2[o2 : o2 + common_w * 4]:
            same += common_w
            continue
        for x in range(common_w):
            p1 = o1 + x * 4
            p2 = o2 + x * 4
            if (
                abs(b1[p1] - b2[p2]) <= tolerance
                and abs(b1[p1 + 1] - b2[p2 + 1]) <= tolerance
                and abs(b1[p1 + 2] - b2[p2 + 2]) <= tolerance
                and abs(b1[p1 + 3] - b2[p2 + 3]) <= tolerance
            ):
                same += 1
    changed = total - same
    return round((changed * 100.0) / total, 1)


def stitch_side_by_side(path_a, path_b, out_path, max_height=MAX_STITCH_HEIGHT):
    """Stitch two PNGs side by side with a neutral divider and return diff metadata."""
    w1, h1, b1 = read_png(path_a)
    w2, h2, b2 = read_png(path_b)
    cropped = False
    if h1 > max_height:
        h1 = max_height
        b1 = b1[: w1 * h1 * 4]
        cropped = True
    if h2 > max_height:
        h2 = max_height
        b2 = b2[: w2 * h2 * 4]
        cropped = True
    pct = diff_percent(w1, h1, b1, w2, h2, b2)
    out_w = w1 + DIVIDER_WIDTH + w2
    out_h = max(h1, h2)
    canvas = bytearray(bytes((0xD4, 0xD4, 0xD8, 0xFF)) * (out_w * out_h))
    divider = bytes((0x80, 0x80, 0x80, 0xFF)) * DIVIDER_WIDTH
    out_stride = out_w * 4
    s1 = w1 * 4
    s2 = w2 * 4
    div_off = s1
    right_off = s1 + DIVIDER_WIDTH * 4
    for y in range(out_h):
        row_off = y * out_stride
        if y < h1:
            canvas[row_off : row_off + s1] = b1[y * s1 : (y + 1) * s1]
        canvas[row_off + div_off : row_off + right_off] = divider
        if y < h2:
            canvas[row_off + right_off : row_off + right_off + s2] = b2[y * s2 : (y + 1) * s2]
    write_png(out_path, out_w, out_h, bytes(canvas))
    return {
        "out": str(out_path),
        "left": (w1, h1),
        "right": (w2, h2),
        "diff_pct": pct,
        "cropped": cropped,
    }


def _resolve_report(spec):
    path = Path(spec)
    if path.suffix.lower() == ".json" or path.exists():
        if not path.is_file():
            raise CompareError(f"Report file not found: {spec}")
        label = path.stem
    else:
        path = LOOK_DIR / f"{spec}.json"
        if not path.is_file():
            raise CompareError(f"No capture named {spec} found at {path}. Run mp.py look first.")
        label = spec
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise CompareError(f"{path} is not valid JSON: {exc}") from None
    if not isinstance(data, list):
        raise CompareError(f"{path} is not a look report list.")
    return data, label


def _fault_keys(entry):
    return {(f.get("kind", ""), f.get("where", "")) for f in entry.get("faults", [])}


def _pick_image(entry_a, entry_b):
    use_fold = bool(entry_a.get("fold_image") or entry_b.get("fold_image"))
    img_a = (entry_a.get("fold_image") if use_fold and entry_a.get("fold_image") else entry_a.get("image"))
    img_b = (entry_b.get("fold_image") if use_fold and entry_b.get("fold_image") else entry_b.get("image"))
    return img_a, img_b, use_fold


def _snap(entry, label):
    """The step name of a snapshot, without the capture name. Empty for a capture without steps."""
    if isinstance(entry.get("snap"), str):
        return entry["snap"]
    state = entry.get("state") or ""
    if state == label:
        return ""
    return state[len(label) + 1 :] if state.startswith(f"{label}-") else state


def _by_capture(report, label):
    return {(_snap(e, label), e.get("width"), e.get("scheme")): e for e in report if isinstance(e, dict)}


def _capture_name(key):
    return " ".join(str(part) for part in key if part != "")


def compare_reports(report_a, report_b, out_dir, label_a, label_b):
    """Compare two look reports by (step, width, scheme), stitch composites, and print deltas."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    map_a = _by_capture(report_a, label_a)
    map_b = _by_capture(report_b, label_b)
    if len({k[0] for k in map_a}) == 1 and len({k[0] for k in map_b}) == 1:
        # One snapshot on each side is one pair, whatever the two steps are called.
        map_a = {("", *k[1:]): e for k, e in map_a.items()}
        map_b = {("", *k[1:]): e for k, e in map_b.items()}
    keys = [k for k in map_a if k in map_b]
    if not keys:
        raise CompareError("The two reports share no matching step, width and scheme captures.")
    total_resolved = 0
    total_added = 0
    for key in keys:
        ea, eb = map_a[key], map_b[key]
        name = _capture_name(key)
        img_a, img_b, used_fold = _pick_image(ea, eb)
        if not img_a or not img_b:
            raise CompareError(f"Missing image path in report for {name}.")
        out_path = out_dir / f"{label_a}-vs-{label_b}-{name.replace(' ', '-')}.png"
        info = stitch_side_by_side(img_a, img_b, out_path)
        fa, fb = _fault_keys(ea), _fault_keys(eb)
        resolved = sorted(fa - fb)
        added = sorted(fb - fa)
        ma, mb = set(ea.get("messages", [])), set(eb.get("messages", []))
        msg_resolved = sorted(ma - mb)
        msg_added = sorted(mb - ma)
        total_resolved += len(resolved) + len(msg_resolved)
        total_added += len(added) + len(msg_added)
        h_delta = eb.get("height", 0) - ea.get("height", 0)
        lcp_delta = eb.get("lcp", 0) - ea.get("lcp", 0)
        cls_delta = round(eb.get("cls", 0) - ea.get("cls", 0), 3)
        note = " (above-the-fold)" if used_fold else ""
        if info["cropped"]:
            note += f" (cropped at {MAX_STITCH_HEIGHT}px)"
        print(f"\n{out_path}{note}")
        print(
            f"  {name}: diff {info['diff_pct']:.1f}%  "
            f"height {h_delta:+d} px  LCP {lcp_delta:+d} ms  CLS {cls_delta:+.3f}"
        )
        print(f"  faults resolved: {len(resolved) + len(msg_resolved)}  added: {len(added) + len(msg_added)}")
        for kind, where in resolved[:4]:
            print(f"    - {kind}  {where}".rstrip())
        for msg in msg_resolved[:3]:
            print(f"    - {msg}")
        for kind, where in added[:4]:
            print(f"    + {kind}  {where}".rstrip())
        for msg in msg_added[:3]:
            print(f"    + {msg}")
    only_a = sorted(k for k in map_a if k not in map_b)
    only_b = sorted(k for k in map_b if k not in map_a)
    if only_a:
        print(f"\nOnly in {label_a}: {', '.join(_capture_name(k) for k in only_a)}")
    if only_b:
        print(f"Only in {label_b}: {', '.join(_capture_name(k) for k in only_b)}")
    print(
        f"\nCompared {len(keys)} pair(s). Resolved {total_resolved}, added {total_added}. "
        "Open the composite images to judge which version is better."
    )
    return 0


def run(args):
    left_path = Path(args.left)
    right_path = Path(args.right)
    is_png_pair = left_path.suffix.lower() == ".png" and right_path.suffix.lower() == ".png"
    if is_png_pair:
        if not left_path.is_file():
            raise CompareError(f"Image file not found: {args.left}")
        if not right_path.is_file():
            raise CompareError(f"Image file not found: {args.right}")
        out_path = Path(args.out) if args.out else COMPARE_DIR / f"{left_path.stem}-vs-{right_path.stem}.png"
        if out_path.is_dir():
            out_path = out_path / f"{left_path.stem}-vs-{right_path.stem}.png"
        info = stitch_side_by_side(left_path, right_path, out_path)
        crop_note = f" (cropped at {MAX_STITCH_HEIGHT}px)" if info["cropped"] else ""
        print(f"{info['out']}{crop_note}")
        print(f"  left {info['left'][0]}x{info['left'][1]}  right {info['right'][0]}x{info['right'][1]}  diff {info['diff_pct']:.1f}%")
        return 0
    if left_path.suffix.lower() == ".png" or right_path.suffix.lower() == ".png":
        raise CompareError("Compare either two PNG files or two look reports/capture names.")
    report_a, label_a = _resolve_report(args.left)
    report_b, label_b = _resolve_report(args.right)
    out_dir = Path(args.out) if args.out else COMPARE_DIR
    return compare_reports(report_a, report_b, out_dir, label_a, label_b)


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="mp.py compare", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("left", help="left PNG file, look JSON report, or capture name")
    parser.add_argument("right", help="right PNG file, look JSON report, or capture name")
    parser.add_argument("--out", help="output PNG path (for PNGs) or folder (for reports)")
    try:
        return run(parser.parse_args(argv))
    except CompareError as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
