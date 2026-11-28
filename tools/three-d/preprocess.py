"""Normalize independent reference images while keeping their original bytes."""
from __future__ import annotations

import base64
import io
import os
from pathlib import Path

from common import VIEWS

FORMATS = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}
MAX_BYTES = 24 * 1024**2

def prepare(images, folder, engine, settings):
    from PIL import Image, ImageOps
    if not isinstance(images, dict) or not images.get("front") or any(view not in VIEWS for view in images):
        raise ValueError("A front image is required.")
    original = folder / "images"
    original.mkdir()
    prepared = folder / "prepared"
    prepared.mkdir()
    normalized, references = {}, {}
    session = None
    multiple = engine == "multi" or (engine == "single" and settings.get("multiImage") is True)
    if multiple and len(images) < 2:
        raise ValueError("Add at least one reference image in addition to the front view.")
    for view in VIEWS:
        if view not in images:
            continue
        raw = base64.b64decode(images[view], validate=True)
        if not 0 < len(raw) <= MAX_BYTES:
            raise ValueError(f"{view.title()} View must be under 24 MB.")
        with Image.open(io.BytesIO(raw)) as source:
            extension = FORMATS.get(source.format)
            if not extension or source.width * source.height > 50_000_000:
                raise ValueError("Reference images must be PNG, JPEG or WebP and at most 50 megapixels.")
            name = f"{view}.{extension}"
            (original / name).write_bytes(raw)
            references[view] = name
            if not multiple and view != "front":
                continue
            image = ImageOps.exif_transpose(source).convert("RGBA")
        image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        alpha = image.getchannel("A")
        if alpha.getextrema() == (255, 255) and settings.get("removeBackground") and engine != "multi":
            if session is None:
                from rembg import new_session
                from common import U2NET_MD5
                from weights import checksum
                local = Path(os.environ["U2NET_HOME"]) / "u2net.onnx"
                if not local.is_file() or not checksum(local, U2NET_MD5):
                    raise RuntimeError("U²-Net is unavailable or damaged. Run Repair before removing backgrounds offline.")
                session = new_session("u2net", providers=["CPUExecutionProvider"])
            from rembg import remove
            image = remove(image.convert("RGB"), session=session).convert("RGBA")
            alpha = image.getchannel("A")
        # Use the visible alpha silhouette when present, and preserve the original ratio on a square canvas.
        bounds = alpha.point(lambda value: 255 if value >= 16 else 0).getbbox()
        if bounds is None:
            raise ValueError(f"{view.title()} View has no visible subject.")
        image = image.crop(bounds)
        image = ImageOps.contain(image, (460, 460), Image.Resampling.LANCZOS)
        # The multi-view backend uses alpha to decide whether to run RMBG; keep full-opacity inputs
        # distinguishable from authored transparency until that step.
        if engine == "multi" and settings.get("removeBackground") and alpha.getextrema() == (255, 255):
            canvas = ImageOps.pad(image.convert("RGB"), (512, 512), color=(0, 0, 0))
        else:
            canvas = Image.new("RGBA", (512, 512))
            canvas.paste(image, ((512 - image.width) // 2, (512 - image.height) // 2))
        path = prepared / f"{view}.png"
        canvas.save(path)
        if engine == "single":
            conditioning = Image.new("RGB", canvas.size)
            conditioning.paste(canvas, mask=canvas.getchannel("A"))
            path = prepared / f"{view}-conditioning.png"
            conditioning.save(path)
        normalized[view] = path
    with Image.open(original / references["front"]) as source:
        thumb = ImageOps.exif_transpose(source).convert("RGBA")
        thumb.thumbnail((256, 256), Image.Resampling.LANCZOS)
        thumb.save(folder / "thumbnail.png")
    return normalized, references
