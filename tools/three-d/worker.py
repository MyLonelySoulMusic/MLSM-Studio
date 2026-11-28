"""JSON Lines worker for the native 3D workspace."""
from __future__ import annotations

import json
from contextlib import contextmanager, nullcontext
import os
import platform
import shutil
import sys
import time
from pathlib import Path

from common import (HERE, EnginePaths, binary, blender, choice, emit, host_value,
                    integer, phase, plain_name)
from engines import get_engine, run
from keychain import token
import projects

def status(root):
    memory = int(host_value("hw.memsize") or 0)
    version = platform.mac_ver()[0]
    mac = int(version.split(".")[0] or 0)
    return {"memoryBytes": memory, "macOS": version, "diskFree": shutil.disk_usage(root).free,
            "blender": bool(blender()), "uv": bool(binary("uv")), "git": bool(binary("git")),
            "engines": [get_engine(root, engine).status(memory, mac) for engine in ("single", "tripo", "multi")]}

def invoke_runtime(root, engine, stage, action, request):
    paths = EnginePaths(root, engine)
    if not paths.python.is_file():
        raise RuntimeError("Install the Single Image runtime to enable local mesh tools.")
    args = [str(paths.python), "-B", "-u", str(HERE / "worker.py"), str(root), str(stage), action]
    run(args, env=paths.environment(), data=json.dumps(request) + "\n", fallback="3D operation failed; see the log")

def launch(engine, settings, flags):
    paths = engine.paths
    env = paths.environment()
    env["TMPDIR"] = os.environ["MLSM_3D_JOB_TMP"]
    env["MLSM_3D_REMOVE_BACKGROUND"] = "1" if settings.get("removeBackground") else "0"
    if engine.name == "multi":
        for key in ("SPARSE_CONV_BACKEND", "ATTN_BACKEND", "SPARSE_ATTN_BACKEND", "MTL_CAPTURE_ENABLED"):
            env.pop(key, None)
    args = [str(paths.python), "-B", "-u", str(HERE / "inference.py"), str(engine.root), engine.name, *flags]
    run(args, cwd=paths.source, env=env, fallback="TRELLIS.2 failed; see the log")

def generate(root, stage, request):
    from mesh import geometry_checkpoint, load, materials, save_scene, stats
    from preprocess import prepare
    import secrets
    from common import AZIMUTHS
    start = time.monotonic()
    engine = get_engine(root, request.get("engine"))
    engine.require_ready()
    settings = dict(request["settings"])
    if "multiImage" in settings and not isinstance(settings["multiImage"], bool):
        raise ValueError("Invalid Multi-Image MLX setting.")
    if engine.name != "tripo" and settings.get("randomSeed"):
        settings["seed"] = secrets.randbits(32)
    engine.validate(settings)
    name = plain_name(request.get("name"))
    folder = stage / "project"
    folder.mkdir()
    phase("Preparing images")
    prepared, references = prepare(request.get("images"), folder, engine.name, settings)
    output = folder / "original.glb"
    checkpoint = folder / "checkpoints" if engine.supports_checkpoint and settings.get("checkpoint") else None
    if engine.supports_checkpoint and not settings.get("texture") and checkpoint is None:
        checkpoint = stage / "geometry"
    phase("Loading AI models")
    launch(engine, settings, engine.arguments(prepared, output, settings, checkpoint))
    phase("Exporting 3D model")
    if engine.name == "single" and not settings.get("texture"):
        geometry_checkpoint(checkpoint, output)
    if engine.name == "multi" and not settings.get("texture"):
        # The upstream geometry-only path writes raw Z-up. Align with the textured GLB.
        scene = load(output)
        scene.apply_transform([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]])
        save_scene(scene, output)
    if not output.is_file():
        raise RuntimeError("TRELLIS.2 returned without producing a GLB mesh.")
    if engine.name != "tripo" and (settings.get("opaque") or not settings.get("pbr")):
        scene = load(output)
        materials(scene, opaque=settings.get("opaque"), pbr=settings.get("pbr"))
        save_scene(scene, output)
    info = stats(output)
    can_resume = bool(checkpoint and checkpoint.parent == folder and (checkpoint / "texture.npz").is_file()
                      and (checkpoint / "mesh_raw.npz").is_file())
    shutil.rmtree(folder / "prepared")
    for file in folder.iterdir():
        if file.name.startswith("original") and file != output:
            file.unlink()
    data = projects.metadata(name, info, engine=engine.name,
                             engineVersion=engine.version, engineRevision=engine.revision,
                             settings=settings, durationSeconds=time.monotonic() - start,
                             references=references,
                             conditioningViews={view: None if engine.name == "single" and settings.get("multiImage") else AZIMUTHS[view]
                                                for view in prepared},
                             checkpoint=can_resume, thumbnail=True,
                             **({"seed": settings["seed"]} if engine.name != "tripo" else {}))
    return projects.publish(root, folder, data)

def mesh_action(root, stage, action, request):
    from mesh import MAX_MODEL_BYTES, export_model, load, materials, optimize, save_scene, stats
    if action == "import":
        source = Path(request["path"])
        if not source.is_absolute() or source.suffix.lower() != ".glb" or not source.is_file():
            raise ValueError("Choose a local .glb file.")
        if source.stat().st_size > MAX_MODEL_BYTES:
            raise ValueError("The selected GLB exceeds 512 MB.")
        phase("Inspecting GLB")
        folder = stage / "project"
        folder.mkdir()
        output = folder / "original.glb"
        shutil.copyfile(source, output)
        data = projects.metadata(request.get("name", source.stem[:120]), stats(output), engine="imported", references={}, thumbnail=False)
        return projects.publish(root, folder, data)
    folder, data = projects.project(root, request.get("id"))
    source = projects.model_path(folder, data, request.get("version"))
    output = stage / "model.glb"
    options = request.get("options") or {}
    if action == "export":
        kind = choice(request, "format", ("glb", "gltf", "obj", "stl", "ply", "fbx"))
        return export_model(source, projects.destination(request.get("path"), "zip" if kind == "obj" else kind),
                            kind, request.get("surface"))
    phase("Processing mesh")
    if action == "resume":
        if not data.get("checkpoint") or data["engine"] != "single":
            raise ValueError("This project has no complete TRELLIS.2 checkpoint.")
        engine = get_engine(root, "single")
        engine.require_ready()
        if data["engineRevision"] != engine.revision:
            raise RuntimeError("This checkpoint requires the original engine revision.")
        settings = dict(data["settings"])
        settings.update({"triangles": integer(options, "triangles", 1000, 2_000_000),
                         "textureSize": choice(options, "textureSize", engine.textures), "simplify": True})
        # Resuming baking requires the texture, not the original resolution or inference budget.
        engine.validate({**settings, "resolution": 512, "multiImage": False})
        launch(engine, settings, engine.arguments(None, output, settings, folder / "checkpoints"))
        if settings.get("opaque") or not settings.get("pbr") or options.get("surface"):
            scene = load(output)
            materials(scene, opaque=settings.get("opaque"), pbr=settings.get("pbr"), surface=options.get("surface"))
            save_scene(scene, output)
        info = stats(output)
    else:
        info = optimize(source, output, options)
    return projects.store_version(folder, data, output, request.get("name"), info)

def main(root, stage, request, internal):
    action = request.get("action")
    if internal:
        return generate(root, stage, request) if action == "generate" else mesh_action(root, stage, action, request)
    if action == "status":
        return status(root)
    if action == "list":
        return projects.list_projects(root)
    if action in ("saveToken", "clearToken"):
        token("save" if action == "saveToken" else "clear", request.get("token"))
        return None
    if action in ("install", "update", "repair", "remove"):
        engine = get_engine(root, request.get("engine"))
        if action == "remove":
            if engine.paths.root.exists():
                engine.paths.root.rename(stage / "removed")
            return engine.status()
        return engine.install(stage, repair=action == "repair")
    if action in ("rename", "delete", "duplicate"):
        return projects.manage(root, stage, action, request)
    if action == "generate":
        engine = get_engine(root, request.get("engine"))
        engine.require_ready()
        invoke_runtime(root, engine.name, stage, action, request)
        return None
    if action in ("import", "optimize", "resume", "export"):
        runtime = "single"
        if action != "resume":
            runtime = next((name for name in ("single", "tripo", "multi") if get_engine(root, name).status()["runtimeInstalled"]), "single")
        invoke_runtime(root, runtime, stage, action, request)
        return None
    raise ValueError("Unsupported 3D action.")

@contextmanager
def operation_lock(root):
    import fcntl

    with (root / "operations.lock").open("a") as file:
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("A 3D operation is already running in another MLSM Studio window.") from None
        yield

if __name__ == "__main__":
    try:
        root, stage = (Path(argument).resolve() for argument in sys.argv[1:3])
        request = json.loads(sys.stdin.readline(135_000_000))
        os.umask(0o077)
        os.environ["MLSM_3D_JOB_TMP"] = str(stage)
        mode = sys.argv[3] if len(sys.argv) > 3 else None
        if mode not in (None, "--lock"):
            if request.get("action") != mode:
                raise ValueError("Mismatched 3D worker action.")
            emit("result", result=main(root, stage, request, True))
        else:
            with operation_lock(root) if mode == "--lock" else nullcontext():
                result = main(root, stage, request, False)
                if request.get("action") not in ("generate", "import", "optimize", "resume", "export"):
                    emit("result", result=result)
    except MemoryError:
        emit("error", message="Out of memory. Close other GPU workloads or choose Preview.")
        sys.exit(1)
    except Exception as error:
        emit("error", message=str(error) or type(error).__name__)
        sys.exit(1)
