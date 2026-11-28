"""Filesystem-backed 3D projects and immutable model versions."""
from __future__ import annotations

import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path

from common import atomic_json, identifier, plain_name, read_json

def now():
    return datetime.now(timezone.utc).isoformat()

def new_id():
    return uuid.uuid4().hex

def project(root, value):
    path = root / "projects" / identifier(value)
    if not (path / "project.json").is_file():
        raise ValueError("3D project unavailable.")
    return path, read_json(path / "project.json")

def model_path(folder, data, version):
    if version in (None, "original"):
        return folder / "original.glb"
    version = identifier(version)
    if not any(item["id"] == version for item in data["versions"]):
        raise ValueError("3D model version unavailable.")
    return folder / "versions" / f"{version}.glb"

def list_projects(root):
    items = []
    for manifest in (root / "projects").glob("*/project.json"):
        try:
            data = read_json(manifest)
            if identifier(data["id"]) == manifest.parent.name and (manifest.parent / "original.glb").is_file():
                items.append(data)
        except (OSError, KeyError, ValueError):
            continue
    return sorted(items, key=lambda data: data["createdAt"], reverse=True)

def publish(root, staged, data):
    library = root / "projects"
    library.mkdir(parents=True, exist_ok=True)
    atomic_json(staged / "project.json", data)
    staged.rename(library / data["id"])
    return data

def manage(root, stage, action, request):
    folder, data = project(root, request.get("id"))
    if action == "rename":
        data["name"] = plain_name(request.get("name"))
        atomic_json(folder / "project.json", data)
        return data
    if action == "delete":
        folder.rename(stage / "deleted")
        return None
    data["id"] = new_id()
    data["createdAt"] = now()
    data["name"] = plain_name(request.get("name"))
    copy = stage / "duplicate"
    shutil.copytree(folder, copy)
    return publish(root, copy, data)

def metadata(name, info, **fields):
    return {"schemaVersion": 1, "id": new_id(), "name": plain_name(name), "createdAt": now(),
            "versions": [], "stats": info, **fields}

def store_version(folder, data, path, name, info):
    version = {"id": new_id(), "name": plain_name(name), "createdAt": now(), "stats": info}
    versions = folder / "versions"
    versions.mkdir(exist_ok=True)
    destination = versions / f"{version['id']}.glb"
    path.rename(destination)
    data["versions"].append(version)
    try:
        atomic_json(folder / "project.json", data)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return {"project": data, "version": version["id"]}

def destination(value, extension):
    if not isinstance(value, str):
        raise ValueError("Select an export destination.")
    path = Path(value)
    if not path.is_absolute() or path.suffix.lower() != "." + extension or not path.parent.is_dir():
        raise ValueError(f"Select a valid .{extension} export destination.")
    return path
