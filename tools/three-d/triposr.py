"""TripoSR inference via the upstream MLX API, with optional base-color UV baking."""
from __future__ import annotations

import shutil
from pathlib import Path

from common import emit, phase

def bake(mesh, size):
    import numpy as np
    import trimesh
    import xatlas
    from PIL import Image
    from scipy.ndimage import distance_transform_edt
    from triposr_mlx.texture_geometry import rasterize
    phase("UV mapping")
    atlas = xatlas.Atlas()
    atlas.add_mesh(np.asarray(mesh.vertices, dtype=np.float32), np.asarray(mesh.faces, dtype=np.uint32))
    pack = xatlas.PackOptions()
    pack.resolution = size
    pack.padding = 4
    atlas.generate(pack_options=pack)
    mapping, triangles, uv = atlas[0]
    phase("Baking base-color texture")
    screen = np.zeros((len(uv), 3), dtype=np.float32)
    screen[:, :2] = uv * size - 0.5
    screen[:, 1] = size - 1 - screen[:, 1]
    colors = np.asarray(mesh.visual.vertex_colors[mapping, :3], dtype=np.float32)
    pixels, _, hit = rasterize(screen, triangles.astype(np.int32), colors, size, size)
    if not (hit >= 0).any():
        raise ValueError("UV atlas contains no covered texels.")
    nearest = distance_transform_edt(hit < 0, return_distances=False, return_indices=True)
    filled = np.rint(pixels[tuple(nearest)]).clip(0, 255).astype(np.uint8)
    material = trimesh.visual.material.PBRMaterial(baseColorTexture=Image.fromarray(filled), alphaMode="OPAQUE",
                                                  metallicFactor=0.0, roughnessFactor=0.85)
    return trimesh.Trimesh(vertices=mesh.vertices[mapping], faces=triangles, vertex_normals=mesh.vertex_normals[mapping],
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=material), process=False)

def generate(paths, reference, output, resolution, target, texture, _opaque):
    import mlx.core as mx
    import trimesh
    from PIL import Image
    from triposr_mlx.pipeline import Pipeline
    from mesh import decimate, save_scene

    if not mx.metal.is_available():
        raise RuntimeError("MLX Metal is unavailable.")
    mx.set_default_device(mx.gpu)
    phase("Loading AI models")
    model = Pipeline(paths.root / "converted")
    labels = {"preprocessing": "Preparing images", "encoding": "Image conditioning",
              "reconstructing": "Generating 3D structure", "sampling": "Sampling the geometry grid",
              "meshing": "Generating geometry"}
    previous = None
    fraction_before = -1.0
    def progress(stage, fraction):
        nonlocal previous, fraction_before
        if stage in labels and (stage != previous or fraction - fraction_before >= 0.04 or fraction == 1):
            emit("progress", message=labels[stage], fraction=fraction if fraction > 0 else None)
            previous, fraction_before = stage, fraction
    output = Path(output)
    intermediate = output.parent / "tripo-work"
    with Image.open(reference) as image:
        info = model.generate(image, intermediate, resolution=int(resolution), remove_background=False, progress=progress)
    emit("metrics", mlxPeakBytes=info["peak_mlx_memory_bytes"])
    mesh = trimesh.load_mesh(intermediate / "mesh.glb", process=False)
    if int(target) and len(mesh.faces) > int(target):
        phase("Processing mesh")
        mesh = decimate(mesh, int(target))
        mesh.fix_normals()
    if int(texture):
        mesh = bake(mesh, int(texture))
    phase("Exporting 3D model")
    save_scene(mesh.scene(), output)
    shutil.rmtree(intermediate)
