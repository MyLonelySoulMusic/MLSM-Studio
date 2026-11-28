"""Versioned local protocol and configuration shared by the 3D workers."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = json.loads((HERE / "models.json").read_text())
ENGINES = {
    "tripo": ("https://github.com/sachaarbonel/tripo-mlx.git", "99c496332cd6494e8739d49d41427fb69324f42c"),
    "single": ("https://github.com/lyonsno/trellis2mlx.git", "449bfbc011401fe03d684a01f0b1068bfe8f6ceb"),
    "multi": ("https://github.com/jgranie/trellis.2-mlx.git", "c081c4711195f940b0ad9d160ab81a2ee4b6a2d5"),
}
VIEWS = ("front", "back", "left", "right")
# The experimental backend explicitly labels a +45° camera as front-right.
AZIMUTHS = dict(zip(VIEWS, (0, 180, 270, 90)))
U2NET_MD5 = "60024c5c889badc19c04ad937298a77b"
U2NET_SIZE = 175_997_641

def emit(kind, **fields):
    print(json.dumps({"type": kind, **fields}, ensure_ascii=False, allow_nan=False), flush=True)

def phase(message):
    emit("phase", message=message)

def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{32}", value):
        raise ValueError("Invalid 3D project or version identifier.")
    return value

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))

def atomic_json(path, data):
    temp = path.with_suffix(".pending")
    with temp.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2, allow_nan=False)
        file.flush()
        os.fsync(file.fileno())
    temp.replace(path)

def search_path():
    return f"{os.environ.get('PATH', '')}:{Path.home() / '.local/bin'}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

def binary(name):
    return shutil.which(name, path=search_path())

def blender():
    return binary("blender") or next((str(p) for p in (
        Path("/Applications/Blender.app/Contents/MacOS/Blender"),
        Path.home() / "Applications/Blender.app/Contents/MacOS/Blender",
    ) if p.is_file()), None)

def host_value(name):
    try:
        return subprocess.check_output(["/usr/sbin/sysctl", "-n", name], text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.SubprocessError):
        return None

def supported(engine, memory=None, mac=None):
    import platform
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        return "TRELLIS.2 requires native Apple Silicon on macOS."
    if mac is None:
        mac = int(platform.mac_ver()[0].split(".")[0] or 0)
    if memory is None:
        memory = int(host_value("hw.memsize") or 0)
    if engine == "multi" and (mac < 27 or memory < 24 * 1024**3):
        return "Multi-View MPS requires macOS 27, at least 24 GB and the Xcode Metal Toolchain. Select TRELLIS.2 Multi-Image MLX on this Mac."
    if engine == "tripo" and (mac < 14 or 0 < memory < 8 * 1024**3):
        return "TripoSR MLX requires macOS 14 and at least 8 GB of unified memory."
    if engine == "single" and (mac < 14 or 0 < memory < 16 * 1024**3):
        return "This TRELLIS.2 MLX runtime requires macOS 14 and at least 16 GB of unified memory."
    return None

class EnginePaths:
    def __init__(self, root, engine):
        self.root = root / "engines" / engine
        self.source = self.root / "source"
        self.python = (self.source if engine == "multi" else self.root) / ".venv/bin/python"
        self.cache = self.root / "hub"
        self.background = self.root / "background"
        self.runtime = self.root / "runtime.json"
        self.receipt = self.root / "weights.json"

    def environment(self, offline=True):
        env = os.environ.copy()
        for key in ("HF_TOKEN", "HUGGING_FACE_HUB_TOKEN", "HF_TOKEN_PATH", "PYTHONPATH", "PYTHONHOME",
                    "PYTORCH_ENABLE_MPS_FALLBACK", "VIRTUAL_ENV", "CONDA_PREFIX", "UV_PROJECT_ENVIRONMENT",
                    "MODEL_CHECKSUM_DISABLED"):
            env.pop(key, None)
        env.update({
            "HF_HOME": str(self.root / "hf"), "HF_HUB_CACHE": str(self.cache),
            "HF_HUB_DISABLE_IMPLICIT_TOKEN": "1", "HF_HUB_DISABLE_TELEMETRY": "1",
            "U2NET_HOME": str(self.background), "PYTHONNOUSERSITE": "1", "PYTHONUNBUFFERED": "1",
            "PATH": f"{self.python.parent}:{search_path()}",
            "NUMBA_CACHE_DIR": str(self.root / "numba-cache"),
            "UV_CACHE_DIR": str(self.root / "uv-cache"),
            "HF_HUB_OFFLINE": "1" if offline else "0", "TRANSFORMERS_OFFLINE": "1" if offline else "0",
        })
        return env

    def model_dir(self, model):
        return self.cache / ("models--" + model["repo"].replace("/", "--")) / "snapshots" / model["revision"]

def model_files(engine):
    groups = {"tripo": ("tripo",), "single": ("dino", "core", "sparse"), "multi": ("dino", "rmbg", "core", "sparse")}[engine]
    for group in groups:
        model = MODELS[group]
        for name, details in model["files"].items():
            if engine == "single" and ("imgshape2tex_dit_1_3B_1024" in name or name == "pipeline.json"):
                continue
            yield group, model, name, details

def expected_bytes(engine):
    return sum(info["size"] for _, _, _, info in model_files(engine)) + (U2NET_SIZE if engine in ("single", "tripo") else 0)

def integer(options, key, lower, upper):
    value = options.get(key)
    if type(value) is not int or not lower <= value <= upper:
        raise ValueError(f"Invalid {key}: expected an integer between {lower} and {upper}.")
    return value

def choice(options, key, choices):
    value = options.get(key)
    if value not in choices:
        raise ValueError(f"Invalid {key}.")
    return value

def plain_name(name):
    if not isinstance(name, str):
        raise ValueError("Enter a project name.")
    name = name.strip()
    if not name or len(name) > 120 or any(ord(c) < 32 for c in name):
        raise ValueError("Enter a project name between 1 and 120 characters.")
    return name
