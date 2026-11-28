"""Inspect, optimize and export static glTF assets independently of inference."""
from __future__ import annotations

import math
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path

from common import HERE, blender, integer, phase

MAX_MODEL_BYTES = 512 * 1024**2

def load(path):
    import trimesh
    with path.open("rb") as file:
        header = file.read(12)
        if len(header) != 12 or struct.unpack("<4sII", header) != (b"glTF", 2, path.stat().st_size):
            raise ValueError("Invalid GLB 2.0 file.")
    if path.stat().st_size > MAX_MODEL_BYTES:
        raise ValueError("This GLB exceeds the viewer's 512 MB limit.")
    # A GLB imported from Finder must be self-contained. Never resolve embedded paths.
    import json
    with path.open("rb") as file:
        file.seek(12)
        length, kind = struct.unpack("<II", file.read(8))
        if kind != 0x4E4F534A or length > min(path.stat().st_size - 20, 16 * 1024**2):
            raise ValueError("Invalid or unsupported GLB JSON chunk.")
        document = json.loads(file.read(length))
    if any("uri" in asset and not asset["uri"].startswith("data:")
           for key in ("images", "buffers") for asset in document.get(key, [])):
        raise ValueError("Import a GLB with embedded buffers and textures.")
    scene = trimesh.load_scene(path, file_type="glb", process=False)
    if not scene.geometry or any(not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0
                                for mesh in scene.geometry.values()):
        raise ValueError("GLB contains no usable triangular mesh.")
    return scene

def stats(path, scene=None):
    import numpy as np
    scene = load(path) if scene is None else scene
    meshes = [scene.geometry[scene.graph[node][1]] for node in scene.graph.nodes_geometry]
    if not meshes or not np.isfinite(scene.bounds).all():
        raise ValueError("GLB contains no finite mesh bounds.")
    materials, sizes = set(), set()
    for mesh in meshes:
        if not np.isfinite(mesh.vertices).all():
            raise ValueError("GLB contains invalid vertex coordinates.")
        material = getattr(mesh.visual, "material", None)
        if material is None or material.__class__.__name__ == "EmptyMaterial":
            continue
        materials.add(hash(material))
        for slot in ("baseColorTexture", "metallicRoughnessTexture", "normalTexture",
                     "occlusionTexture", "emissiveTexture", "image"):
            image = getattr(material, slot, None)
            if image is not None:
                sizes.add(tuple(image.size))
    return {"vertices": sum(len(m.vertices) for m in meshes), "triangles": sum(len(m.faces) for m in meshes),
            "materials": len(materials), "textures": sorted(sizes), "bounds": scene.extents.tolist(),
            "bytes": path.stat().st_size}

def save_scene(scene, path):
    from trimesh.exchange.gltf import export_glb
    path.write_bytes(export_glb(scene, include_normals=True))

def materials(scene, *, opaque=False, pbr=True, surface=None):
    from trimesh.visual import TextureVisuals
    from trimesh.visual.material import PBRMaterial
    if surface:
        color = surface.get("color", "")
        if not isinstance(color, str) or len(color) != 7 or not color.startswith("#"):
            raise ValueError("Invalid material color.")
        rgb = [int(color[index:index + 2], 16) for index in (1, 3, 5)]
        metal = integer(surface, "metalness", 0, 100) / 100
        rough = integer(surface, "roughness", 0, 100) / 100
    for mesh in scene.geometry.values():
        material = getattr(mesh.visual, "material", None)
        if surface:
            mesh.visual = TextureVisuals(material=PBRMaterial(baseColorFactor=[*rgb, 255], alphaMode="OPAQUE",
                                                                metallicFactor=metal, roughnessFactor=rough))
        elif isinstance(material, PBRMaterial):
            if opaque:
                material.alphaMode = "OPAQUE"
            if not pbr:
                material.metallicRoughnessTexture = None
                material.metallicFactor = 0
                material.roughnessFactor = 1

def geometry_checkpoint(checkpoint, output):
    import numpy as np
    import trimesh
    with np.load(checkpoint / "mesh_clean.npz", allow_pickle=False) as data:
        vertices, faces = data["vertices"], data["faces"]
    vertices = vertices[:, [0, 2, 1]].copy()
    vertices[:, 2] *= -1
    save_scene(trimesh.Trimesh(vertices=vertices, faces=faces, process=False).scene(), output)

def resize_textures(scene, limit):
    from PIL import Image
    for mesh in scene.geometry.values():
        material = getattr(mesh.visual, "material", None)
        for name in ("baseColorTexture", "metallicRoughnessTexture", "normalTexture",
                     "occlusionTexture", "emissiveTexture", "image"):
            image = getattr(material, name, None)
            if image is not None and max(image.size) > limit:
                scaled = image.copy()
                scaled.thumbnail((limit, limit), Image.Resampling.LANCZOS)
                setattr(material, name, scaled)

def decimate(mesh, target):
    import numpy as np
    import trimesh
    import fast_simplification
    from trimesh.visual import TextureVisuals
    if len(mesh.faces) <= target:
        return mesh
    points = np.ascontiguousarray(mesh.vertices, dtype=np.float32)
    faces = np.ascontiguousarray(mesh.faces, dtype=np.int32)
    _, _, collapses = fast_simplification.simplify(points.copy(), faces.copy(), target_count=target, return_collapses=True)
    vertices, triangles, mapping = fast_simplification.replay_simplification(points, faces, collapses)
    if not len(triangles):
        raise ValueError("Decimation produced an empty mesh. Increase the triangle target.")
    output = trimesh.Trimesh(vertices=vertices, faces=triangles, process=False)
    if mesh.visual.kind == "texture":
        uv = mesh.visual.uv
        if uv is not None:
            # Pick the nearest original vertex per collapse cluster to retain its UV charts.
            used = (mapping >= 0) & (mapping < len(vertices))
            original = np.flatnonzero(used)
            mapped = mapping[used]
            distances = np.linalg.norm(points[original] - vertices[mapped], axis=1)
            order = np.lexsort((distances, mapped))
            _, first = np.unique(mapped[order], return_index=True)
            coordinates = np.zeros((len(vertices), 2), dtype=uv.dtype)
            selected = original[order[first]]
            coordinates[mapping[selected]] = uv[selected]
        else:
            coordinates = None
        output.visual = TextureVisuals(uv=coordinates, material=mesh.visual.material)
    elif mesh.visual.kind == "vertex":
        used = (mapping >= 0) & (mapping < len(vertices))
        colors = np.zeros((len(vertices), 4), dtype=np.uint8)
        colors[mapping[used]] = mesh.visual.vertex_colors[used]
        output.visual.vertex_colors = colors
    return output

def remove_artifacts(mesh):
    import numpy as np
    import trimesh
    # Measure connectivity across seams while preserving the original render vertices and UVs.
    _, inverse = np.unique(np.round(mesh.vertices, 7), axis=0, return_inverse=True)
    topology = trimesh.Trimesh(vertices=np.zeros((int(inverse.max()) + 1, 3)),
                                faces=inverse[mesh.faces], process=False)
    groups = trimesh.graph.connected_components(topology.face_adjacency, nodes=np.arange(len(mesh.faces)))
    if len(groups) > 1:
        largest = max(map(len, groups))
        keep = [group for group in groups if len(group) >= max(4, largest * 0.005) or len(group) == largest]
        mesh.update_faces(np.sort(np.concatenate(keep)))
        mesh.remove_unreferenced_vertices()

def optimize(source, output, options):
    import numpy as np
    import trimesh
    scene = load(source)
    target = integer(options, "triangles", 0, 2_000_000)
    texture = integer(options, "textureSize", 0, 4096)
    scale = options.get("scale", 1)
    if type(scale) not in (float, int) or not math.isfinite(scale) or not 0.001 <= scale <= 1000:
        raise ValueError("Scale must be between 0.001 and 1000.")
    if options.get("blender"):
        executable = blender()
        if not executable:
            raise RuntimeError("Blender CLI is unavailable.")
        from common import atomic_json
        config = output.with_suffix(".json")
        atomic_json(config, options)
        subprocess.run([executable, "--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1",
                        "--python", str(HERE / "blender_worker.py"), "--", str(source), str(output), str(config)], check=True)
        scene = load(output)
    else:
        total = sum(len(mesh.faces) for mesh in scene.geometry.values())
        for name, mesh in list(scene.geometry.items()):
            if target:
                mesh = decimate(mesh, max(4, round(target * len(mesh.faces) / total)))
                scene.geometry[name] = mesh
            if options.get("weld"):
                mesh.merge_vertices(merge_tex=False, merge_norm=True)
            elif options.get("deduplicate"):
                mesh.merge_vertices(merge_tex=False, merge_norm=False)
            if options.get("artifacts"):
                remove_artifacts(mesh)
            if options.get("repair"):
                mesh.update_faces(mesh.nondegenerate_faces() & mesh.unique_faces())
                mesh.remove_unreferenced_vertices()
            if options.get("fill"):
                trimesh.repair.fill_holes(mesh)
            if options.get("smooth"):
                trimesh.smoothing.filter_taubin(mesh, iterations=5)
            if options.get("normals") or options.get("repair") or options.get("fill"):
                trimesh.repair.fix_normals(mesh, multibody=True)
    if texture:
        resize_textures(scene, texture)
    if scale != 1:
        scene.apply_scale(scale)
    if options.get("center") or options.get("ground"):
        offset = -scene.bounds.mean(axis=0) if options.get("center") else np.zeros(3)
        if options.get("ground"):
            offset[1] = -scene.bounds[0, 1]
        from trimesh.transformations import translation_matrix
        scene.apply_transform(translation_matrix(offset))
    if options.get("surface"):
        materials(scene, surface=options["surface"])
    save_scene(scene, output)
    return stats(output)

def export_obj(scene, destination):
    from trimesh.exchange.obj import export_obj as serialize
    offsets = {"v": 0, "vt": 0, "vn": 0}
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        material_libraries = []
        textures = {}
        with archive.open("model.obj", "w") as file:
            file.write(b"mtllib model.mtl\n")
            for index, mesh in enumerate(scene.dump()):
                material = getattr(mesh.visual, "material", None)
                if material is not None and hasattr(material, "to_simple"):
                    mesh.visual.material = material.to_simple()
                material = getattr(mesh.visual, "material", None)
                mat_name = f"material_{index}"
                if material is not None:
                    material.name = mat_name
                text, assets = serialize(mesh, include_normals=True, include_color=False,
                                         return_texture=True, write_texture=False, mtl_name="model.mtl")
                file.write(f"o mesh_{index}\n".encode())
                counts = dict.fromkeys(offsets, 0)
                for line in text.splitlines():
                    kind = line.split(" ", 1)[0]
                    if kind in offsets:
                        counts[kind] += 1
                    if kind == "f":
                        fields = []
                        for vertex in line.split()[1:]:
                            fields.append("/".join(str(int(value) + offsets[key]) if value else ""
                                                   for value, key in zip(vertex.split("/"), offsets)))
                        line = "f " + " ".join(fields)
                    if kind not in ("mtllib", "o"):
                        file.write((line + "\n").encode())
                for key in offsets:
                    offsets[key] += counts[key]
                for name, value in (assets or {}).items():
                    if name == "model.mtl":
                        material_libraries.append(value)
                    else:
                        textures[Path(name).name] = value
        for name, value in textures.items():
            archive.writestr(name, value)
        archive.writestr("model.mtl", b"\n".join(material_libraries))

def export_model(source, destination, kind, surface=None):
    from trimesh.exchange.gltf import export_gltf
    phase("Exporting 3D model")
    # Write next to the selected destination for atomic same-volume replacement.
    with tempfile.TemporaryDirectory(prefix=".mlsm-export-", dir=destination.parent) as folder:
        temp = Path(folder) / destination.name
        if kind == "glb" and surface is None:
            shutil.copyfile(source, temp)
        else:
            scene = load(source)
            if surface:
                materials(scene, surface=surface)
            if kind == "glb":
                save_scene(scene, temp)
            elif kind == "gltf":
                files = export_gltf(scene, embed_buffers=True, include_normals=True)
                temp.write_bytes(files["model.gltf"])
            elif kind == "obj":
                export_obj(scene, temp)
            elif kind in ("stl", "ply"):
                mesh = scene.to_geometry()
                if kind == "stl" and (not mesh.is_watertight or not mesh.is_winding_consistent):
                    phase("Exporting STL · mesh is open or inconsistently oriented")
                mesh.export(temp, file_type=kind)
            elif kind == "fbx":
                executable = blender()
                if not executable:
                    raise RuntimeError("FBX export requires Blender CLI.")
                blend_input = Path(folder) / "input.glb"
                save_scene(scene, blend_input)
                subprocess.run([executable, "--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1",
                                "--python", str(HERE / "blender_worker.py"), "--", str(blend_input), str(temp)], check=True)
        with temp.open("rb") as file:
            import os
            os.fsync(file.fileno())
        temp.replace(destination)
    return {"path": str(destination), "bytes": destination.stat().st_size, "format": kind}
