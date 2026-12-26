"""Raster previews in a fresh Pyodide worker, independent of saved originals."""

import base64
import io
import os
import struct
import zlib
from dataclasses import replace
from fractions import Fraction
from itertools import islice

from js import Object, postMessage
from pyodide.ffi import to_js
import matplotlib
import numpy as np

matplotlib.use("agg")
from matplotlib import animation, font_manager, pyplot as plt
from matplotlib.artist import Artist


def send(**data):
    postMessage(to_js(data, dict_converter=Object.fromEntries))


def register_fonts():
    path = "/tmp/NotoSansSC-Regular.otf"
    if not os.path.isfile(path):
        return
    manager = font_manager.fontManager
    manager.addfont(path)
    font = manager.ttflist[-1]
    # Desktop font lists in example code can replace the default sans-serif list.
    installed = {entry.name for entry in manager.ttflist}
    for family in ("SimHei", "Microsoft YaHei", "PingFang SC", "SimSun",
                   "WenQuanYi Zen Hei", "Arial Unicode MS", "Noto Sans CJK SC",
                   "Source Han Sans SC", "微软雅黑", "黑体", "宋体"):
        if family not in installed:
            manager.ttflist.append(replace(font, name=family))
    matplotlib.rcParams["font.family"] = [font.name, "sans-serif"]
    matplotlib.rcParams["font.sans-serif"] = [font.name, *matplotlib.rcParams["font.sans-serif"]]


class InlineAnimation(animation.FuncAnimation):
    def __init__(self, fig, *args, **kwargs):
        super().__init__(fig, *args, **kwargs)
        fig._dada_animation = self
        # Agg has no GUI event loop. Drive the callback from show() instead.
        fig.canvas.mpl_disconnect(self._first_draw_id)


def chunk(kind, payload):
    return (struct.pack(">I", len(payload)) + kind + payload
            + struct.pack(">I", zlib.crc32(payload, zlib.crc32(kind))))


def render_animation(fig, anim):
    # Stream APNG chunks. Keeping 180 full RGBA frames would exhaust mobile memory.
    fig.set_dpi(min(fig.dpi, 1440 / max(fig.get_size_inches())))
    canvas = fig.canvas
    width, height = canvas.get_width_height()
    # Sample long, finite animations across their timeline. For an unbounded
    # generator take a finite preview instead of waiting for it to terminate.
    total = anim._save_count or 240
    limit = min(total, 240)
    if anim._save_count is None:
        print(f"未指定总帧数，最多预览前 {limit} 帧。")
    elif total > limit:
        print(f"动画共 {total} 帧，预览按原时长抽取 {limit} 帧。")
    seconds = max(0.001, min(60, float(anim._interval) * total / (1000 * limit)))
    delay = Fraction(seconds).limit_denominator(1000)
    anim._draw_was_started = True
    if anim._init_func is not None:
        anim._init_draw()
    previous = background = None
    artists = ()
    buf = io.BytesIO()
    count = sequence = 0
    for index, frame in enumerate(islice(anim.new_frame_seq(), total)):
        if index < count * (total - 1) // max(1, limit - 1):
            continue
        anim._draw_frame(frame)
        returned = anim._drawn_artists
        if isinstance(returned, Artist):
            changed = (returned,)
        elif isinstance(returned, (tuple, list)) and all(isinstance(a, Artist) for a in returned):
            changed = tuple(returned)
        else:
            changed = ()
        # Cache the axes, titles and grid when callbacks return the moving artists.
        # Callbacks without a stable artist list get a full canvas redraw.
        if count == 0 and changed:
            artists = tuple(sorted(changed, key=lambda a: a.get_zorder()))
            for artist in artists:
                artist.set_animated(True)
            canvas.draw()
            background = canvas.copy_from_bbox(fig.bbox)
        if background is not None and (fig.stale or set(changed) != set(artists)):
            for artist in artists + changed:
                artist.set_animated(False)
            background = None
        if background is None:
            for artist in changed:
                artist.set_animated(False)
            canvas.draw()
        else:
            canvas.restore_region(background)
            for artist in artists:
                fig.draw_artist(artist)

        # Encode only the changed rectangle. Unchanged pixels in that rectangle
        # become transparent when compositing over an opaque background.
        pixels = np.asarray(canvas.buffer_rgba()).view(np.uint32).reshape(height, width)
        x = y = 0
        tile = pixels
        overlay = 0
        if previous is not None:
            mask = previous != pixels
            rows = np.flatnonzero(mask.any(axis=1))
            cols = np.flatnonzero(mask.any(axis=0))
            if rows.size:
                x, y = int(cols[0]), int(rows[0])
                region = np.s_[y:rows[-1]+1, x:cols[-1]+1]
                tile = pixels[region]
                if (tile >> 24 == 255).all():
                    tile = np.where(mask[region], tile, np.uint32(0))
                    overlay = 1
            else:
                tile = pixels[:1, :1]
        previous = pixels.copy()
        h, w = tile.shape
        raw = np.zeros((h, 4 * w + 1), dtype=np.uint8)
        raw[:, 1:] = tile.view(np.uint8)
        compressed = zlib.compress(raw, 2)
        buf.write(chunk(b"fcTL", struct.pack(">IIIIIHHBB", sequence, w, h, x, y,
                                               delay.numerator, delay.denominator, 0, overlay)))
        sequence += 1
        if count == 0:
            buf.write(chunk(b"IDAT", compressed))
        else:
            buf.write(chunk(b"fdAT", struct.pack(">I", sequence) + compressed))
            sequence += 1
        count += 1
        if count == 1 or count % 10 == 0:
            send(kind="frames", count=count, total=limit)
        if buf.tell() > 11_000_000:
            raise ValueError("动画数据过大，请减少帧数或降低画布分辨率。")
    if not count:
        raise ValueError("动画没有可显示的帧。")
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"acTL", struct.pack(">II", count, 0 if anim.repeat else 1))
            + buf.getvalue() + chunk(b"IEND", b""))


def show(*args, **kwargs):
    for number in plt.get_fignums()[:4]:
        fig = plt.figure(number)
        anim = getattr(fig, "_dada_animation", None)
        if anim is not None:
            image = render_animation(fig, anim)
        else:
            width, height = fig.get_size_inches()
            dpi = min(300, 3600 / max(width, height), (8_000_000 / (width * height)) ** 0.5)
            for scale in (1, 0.72, 0.5):
                buf = io.BytesIO()
                fig.savefig(buf, format="png", dpi=dpi * scale)
                image = buf.getvalue()
                if len(image) <= 4_500_000:
                    break
            else:
                raise ValueError("绘图数据过大，请降低画布分辨率。")
        send(kind="plot", animated=anim is not None, value=base64.b64encode(image).decode("ascii"))
    plt.close("all")


register_fonts()
animation.FuncAnimation = InlineAnimation
plt.show = show
