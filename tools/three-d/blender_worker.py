"""Optional Blender background mesh operations and FBX export."""
import json
import sys
from pathlib import Path

import bmesh
import bpy

source, output, *config = sys.argv[sys.argv.index("--") + 1:]
options = json.loads(Path(config[0]).read_text()) if config else {}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)
objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
if not objects:
    raise ValueError("The model contains no mesh objects.")
for obj in objects:
    obj.data.calc_loop_triangles()
total = sum(len(obj.data.loop_triangles) for obj in objects)
for obj in objects:
    bpy.context.view_layer.objects.active = obj
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if options.get("weld") or options.get("deduplicate"):
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.00001 if options.get("weld") else 0.0000001)
    if options.get("artifacts"):
        remaining = set(bm.verts)
        groups = []
        while remaining:
            stack = [remaining.pop()]
            group = []
            while stack:
                vertex = stack.pop()
                group.append(vertex)
                for edge in vertex.link_edges:
                    neighbor = edge.other_vert(vertex)
                    if neighbor in remaining:
                        remaining.remove(neighbor)
                        stack.append(neighbor)
            groups.append(group)
        largest = max((len(group) for group in groups), default=0)
        debris = [vertex for group in groups if len(group) < max(4, largest * 0.005) and len(group) < largest for vertex in group]
        bmesh.ops.delete(bm, geom=debris, context="VERTS")
    if options.get("repair"):
        bmesh.ops.dissolve_degenerate(bm, edges=list(bm.edges), dist=0.000001)
        loose = [vertex for vertex in bm.verts if not vertex.link_faces]
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    if options.get("fill"):
        bmesh.ops.holes_fill(bm, edges=[edge for edge in bm.edges if edge.is_boundary], sides=12)
    if options.get("smooth"):
        for _ in range(5):
            bmesh.ops.smooth_vert(bm, verts=list(bm.verts), factor=0.2, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    if options.get("normals") or options.get("repair") or options.get("fill"):
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    target = options.get("triangles", 0)
    if target and total > target:
        modifier = obj.modifiers.new("Polygon reduction", "DECIMATE")
        modifier.ratio = target / total
        bpy.ops.object.modifier_apply(modifier=modifier.name)
if output.lower().endswith(".fbx"):
    bpy.ops.export_scene.fbx(filepath=output, path_mode="COPY", embed_textures=True)
else:
    bpy.ops.export_scene.gltf(filepath=output, export_format="GLB")
