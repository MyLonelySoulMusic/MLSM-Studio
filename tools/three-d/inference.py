"""Narrow adapters around the verified upstream entrypoints."""
from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

from common import MODELS, EnginePaths, emit, phase

def upstream(path):
    sys.path.insert(0, str(path.parent))
    spec = importlib.util.spec_from_file_location("trellis_upstream_generate", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def native(paths, args):
    import mlx.core as mx

    if not mx.metal.is_available():
        raise RuntimeError("MLX Metal is unavailable.")
    mx.set_default_device(mx.gpu)
    module = upstream(paths.source / "generate.py")

    class LocalPath:
        def expanduser(self, name):
            prefix = "~/.cache/huggingface/hub/"
            if name.startswith(prefix):
                return str(paths.cache / name[len(prefix):]) + ("/" if name.endswith("/") else "")
            return os.path.expanduser(name)

        def __getattr__(self, member):
            return getattr(os.path, member)

    class LocalOS:
        path = LocalPath()

        def __getattr__(self, member):
            return getattr(os, member)

    # The pinned main has literal Hub cache paths and an optional PyTorch fallback.
    # Override only that module's paths and call its native DINO function directly.
    module.os = LocalOS()
    def features(image, resolution=512):
        from trellmlx.models.dinov3 import extract_features
        phase("Image conditioning")
        features = extract_features(image, image_size=resolution, weights_path=str(paths.model_dir(MODELS["dino"])))
        mx.eval(features)
        mx.clear_cache()
        return features

    def with_phase(function, message):
        def wrapped(*items, **options):
            phase(message)
            return function(*items, **options)
        return wrapped

    module._extract_image_features = features
    module._cleanup_and_simplify_mesh = with_phase(module._cleanup_and_simplify_mesh, "Processing mesh")
    module._select_uv_method = with_phase(module._select_uv_method, "UV mapping")
    from trellmlx import texture_bake
    texture_bake.bake_texture = with_phase(texture_bake.bake_texture, "Baking materials")
    try:
        module.main()
    finally:
        emit("metrics", mlxPeakBytes=mx.get_peak_memory())

def multi(paths):
    module = upstream(paths.source / "generate.py")
    if os.environ.get("SPARSE_CONV_BACKEND") != "flex_gemm":
        raise RuntimeError("The Multi-View Metal convolution backend could not load.")
    if os.environ.get("MLSM_3D_REMOVE_BACKGROUND") != "1":
        from trellis2.pipelines.trellis2_image_to_3d import Trellis2ImageTo3DPipeline
        from PIL import Image
        def keep_background(self, image):
            if image.mode != "RGBA":
                return image.convert("RGB")
            composite = Image.new("RGB", image.size)
            composite.paste(image, mask=image.getchannel("A"))
            return composite
        Trellis2ImageTo3DPipeline.preprocess_image = keep_background
    module.main()

if __name__ == "__main__":
    root, engine, *args = sys.argv[1:]
    paths = EnginePaths(Path(root), engine)
    sys.argv = [str(paths.source / "generate.py"), *args]
    try:
        if engine == "single":
            native(paths, args)
        elif engine == "multi":
            multi(paths)
        else:
            from triposr import generate
            generate(paths, *args)
    except Exception as error:
        emit("error", message=str(error) or type(error).__name__)
        raise
