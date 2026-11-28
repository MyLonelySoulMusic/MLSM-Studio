"""Pinned engine installation, health checks, and isolated execution."""
from __future__ import annotations

import abc
import os
import shutil
import subprocess
import sys
from pathlib import Path

from common import (ENGINES, HERE, MODELS, EnginePaths, atomic_json, binary, choice, emit,
                    expected_bytes, integer, model_files, phase, read_json, supported)
from keychain import token

def run(args, *, env=None, cwd=None, data=None, fallback="Process failed"):
    # Python serializes phases and results. Child stderr never goes to the protocol.
    result = subprocess.run(args, env=env, cwd=cwd, input=data, text=True)
    if result.returncode < 0:
        raise RuntimeError(f"{fallback} (signal {-result.returncode}). Check the generation log and memory.")
    if result.returncode:
        raise RuntimeError(f"{fallback} (exit {result.returncode}).")

def weights_available(paths, engine):
    try:
        files = read_json(paths.receipt)["files"]
        expected = {str((paths.model_dir(model) / name).relative_to(paths.root)): info["size"]
                    for _, model, name, info in model_files(engine)}
        if engine in ("single", "tripo"):
            from common import U2NET_SIZE
            expected["background/u2net.onnx"] = U2NET_SIZE
        if engine == "tripo":
            expected["converted/model.safetensors"] = files["converted/model.safetensors"]
            expected["converted/manifest.json"] = files["converted/manifest.json"]
        return files == expected and all(size > 0 and (paths.root / file).stat().st_size == size
                                        for file, size in expected.items())
    except (OSError, ValueError, KeyError, TypeError):
        return False

class ThreeDEngine(abc.ABC):
    name: str
    resolutions: tuple
    textures: tuple
    supports_checkpoint = False
    entrypoint = "generate.py"

    def __init__(self, root):
        self.root = root
        self.paths = EnginePaths(root, self.name)
        self.repository, self.revision = ENGINES[self.name]

    def status(self, memory=None, mac=None):
        reason = supported(self.name, memory, mac)
        try:
            runtime = read_json(self.paths.runtime)
        except (OSError, ValueError):
            runtime = {}
        installed = bool(self.paths.python.is_file() and (self.paths.source / self.entrypoint).is_file()
                         and runtime.get("revision") == self.revision)
        ready = installed and weights_available(self.paths, self.name)
        return {
            "id": self.name, "supported": reason is None, "reason": reason,
            "version": runtime.get("version"), "revision": runtime.get("revision"),
            "runtimeInstalled": installed, "ready": ready,
            "integrity": "verified" if ready else "incomplete",
            "modelBytes": expected_bytes(self.name), "resolutions": self.resolutions,
            "textures": self.textures, "checkpoint": self.supports_checkpoint,
            "quantization": self.name == "single",
        }

    def install(self, stage, repair=False):
        if reason := supported(self.name):
            raise RuntimeError(reason)
        uv, git = binary("uv"), binary("git")
        if not uv:
            raise RuntimeError("uv is required. Install it from https://docs.astral.sh/uv/ and retry.")
        if not git:
            raise RuntimeError("Git is required. Install Xcode Command Line Tools and retry.")
        paths = self.paths
        paths.root.mkdir(parents=True, exist_ok=True)
        env = paths.environment(offline=False)
        if not paths.source.is_dir():
            phase("Downloading the pinned engine source")
            checkout = stage / "source"
            run([git, "init", "-q", str(checkout)], env=env)
            run([git, "-C", str(checkout), "fetch", "--depth=1", self.repository, self.revision], env=env)
            run([git, "-C", str(checkout), "checkout", "--detach", "FETCH_HEAD"], env=env)
            checkout.rename(paths.source)
        actual = subprocess.check_output([git, "-C", str(paths.source), "rev-parse", "HEAD"], text=True, env=env).strip()
        changes = subprocess.check_output([git, "-C", str(paths.source), "status", "--porcelain", "--untracked-files=no"], text=True, env=env).strip()
        if actual != self.revision or changes:
            if not repair:
                raise RuntimeError("The local engine source differs from the verified revision. Use Repair.")
            # This checkout is owned by the module. Preserve a modified checkout in job staging until the new copy exists.
            replacement = stage / "replacement"
            run([git, "init", "-q", str(replacement)], env=env)
            run([git, "-C", str(replacement), "fetch", "--depth=1", self.repository, self.revision], env=env)
            run([git, "-C", str(replacement), "checkout", "--detach", "FETCH_HEAD"], env=env)
            paths.source.rename(stage / "previous")
            replacement.rename(paths.source)
        phase("Installing and verifying Python and Metal dependencies")
        self.install_runtime(uv, env, repair)
        atomic_json(paths.runtime, {"version": self.version, "revision": self.revision})
        phase("Checking access to model weights")
        saved_token = (token() or "") if self.name != "tripo" else ""
        run([str(paths.python), "-u", str(HERE / "weights.py"), str(self.root), self.name],
            env=env, data=saved_token + "\n", fallback="Model installation failed; see the engine log")
        return self.status()

    def validate(self, settings):
        choice(settings, "resolution", self.resolutions)
        choice(settings, "textureSize", self.textures)
        if self.name != "tripo":
            integer(settings, "steps", 1, 32)
            integer(settings, "seed", 0, 2**32 - 1)
        integer(settings, "triangles", 1000, 2_000_000)

    def require_ready(self):
        current = self.status()
        if not current["supported"]:
            raise RuntimeError(current["reason"])
        if not current["ready"]:
            raise RuntimeError("Install and verify the engine and its model weights first.")

    @abc.abstractmethod
    def install_runtime(self, uv, env, repair): ...

    @abc.abstractmethod
    def arguments(self, prepared, output, settings, checkpoint): ...

class TrellisMLXEngine(ThreeDEngine):
    name = "single"
    version = "0.1.0"
    resolutions = (512, 768, 1024)
    textures = (512, 1024, 2048, 4096)
    supports_checkpoint = True

    def install_runtime(self, uv, env, repair):
        paths = self.paths
        if not paths.python.is_file() or repair:
            run([uv, "venv", "--allow-existing", "--python", "3.12", str(paths.python.parent.parent)], env=env)
        run([uv, "pip", "install", "--python", str(paths.python), str(paths.source)], env=env)
        run([uv, "pip", "check", "--python", str(paths.python)], env=env)
        run([str(paths.python), "-I", "-c", "import mlx.core as m, rembg, trimesh, fast_simplification, xatlas, igl; "
             "assert m.metal.is_available(); m.set_default_device(m.gpu); m.eval(m.ones((4,4)) @ m.ones((4,4)))"], env=env, cwd=paths.source)
        subprocess.run([str(paths.python), str(paths.source / "generate.py"), "--help"], env=env,
                       cwd=paths.source, stdout=subprocess.DEVNULL, check=True)

    def validate(self, settings):
        super().validate(settings)
        choice(settings, "quantization", (0, 4, 8))
        if settings.get("multiImage") and (settings["resolution"] != 512 or settings["textureSize"] > 1024):
            raise ValueError("TRELLIS.2 Multi-Image MLX uses 512 geometry and up to 1024 px textures.")
        memory = self.status_host_memory()
        if 0 < memory <= 16 * 1024**3 and (settings["resolution"] >= 1024 or settings["textureSize"] > 2048):
            raise ValueError("1024 generation and 4096 px textures are disabled on 16 GB Macs.")

    @staticmethod
    def status_host_memory():
        from common import host_value
        return int(host_value("hw.memsize") or 0)

    def arguments(self, prepared, output, settings, checkpoint):
        common = ["--output", str(output), "--target-faces", str(settings["triangles"] if settings.get("simplify") else 0),
                  "--texture-size", str(settings["textureSize"]), "--texture-backend", "gpu"]
        if not settings.get("holeFill") or not settings.get("repair"):
            common.append("--no-hole-fill")
        if not settings.get("repair"):
            common.append("--no-cleanup")
        if settings.get("normals"):
            common.append("--repair-exterior-surface")
        if settings.get("simplify"):
            common.append("--simplify-first")
        if prepared is None:
            return common + ["--resume", str(checkpoint)]
        if settings.get("multiImage"):
            from common import VIEWS
            if len(prepared) < 2:
                raise ValueError("TRELLIS.2 Multi-Image MLX requires a front image and at least one additional view.")
            images = [str(prepared[view]) for view in VIEWS if view in prepared]
        else:
            images = [str(prepared["front"])]
        args = common + ["--image", *images, "--seed", str(settings["seed"]),
                         "--steps", str(settings["steps"]), "--resolution", str(settings["resolution"]),
                         "--quantize", str(settings["quantization"]), "--no-rembg"]
        if settings["resolution"] == 512:
            args.append("--no-cascade")
        if not settings.get("texture"):
            args.extend(["--stop-after-stage", "mesh_clean"])
        if checkpoint is not None:
            args.extend(["--save-checkpoints", str(checkpoint)])
        return args

class TrellisMultiViewEngine(ThreeDEngine):
    name = "multi"
    version = "experimental"
    resolutions = (512, 1024)
    textures = (512, 1024, 2048)

    def install_runtime(self, uv, env, repair):
        paths = self.paths
        env.pop("SKIP_METAL", None)
        # The upstream setup expects the Metal Toolchain. Run its actual doctor before marking it installed.
        run(["/bin/bash", str(paths.source / "setup.sh")], env=env, cwd=paths.source, data="")
        run([str(paths.python), "scripts/doctor.py", "--require-metal"], env=env, cwd=paths.source)

    def arguments(self, prepared, output, settings, checkpoint):
        from common import AZIMUTHS
        if len(prepared) < 2:
            raise ValueError("Multi-View requires a front image and at least one additional view.")
        args = [str(prepared["front"]), "--primary-azimuth", "0", "--output", str(output.with_suffix("")),
                "--offline", "--strict-mps", "--pipeline-type", str(settings["resolution"]),
                "--seed", str(settings["seed"]), "--steps", str(settings["steps"]),
                "--texture-size", str(settings["textureSize"]), "--pbr-alpha-mode",
                "opaque" if settings.get("opaque") else "auto",
                "--pbr-face-target", str(settings["triangles"] if settings.get("simplify") else 0)]
        if not settings.get("texture"):
            args.append("--no-texture")
        for view, path in prepared.items():
            if view != "front":
                args.extend(["--view", str(path), str(AZIMUTHS[view])])
        return args

class TripoSRMLXEngine(ThreeDEngine):
    name = "tripo"
    version = "0.1.0"
    resolutions = (128, 160, 192, 256)
    textures = (512, 1024, 2048)
    entrypoint = "triposr_mlx/pipeline.py"

    def install_runtime(self, uv, env, repair):
        paths = self.paths
        if not paths.python.is_file() or repair:
            run([uv, "venv", "--allow-existing", "--python", "3.12", str(paths.python.parent.parent)], env=env)
        run([uv, "pip", "install", "--python", str(paths.python), f"{paths.source}[convert]", "fast-simplification"],
            env=env, cwd=paths.source)
        run([uv, "pip", "check", "--python", str(paths.python)], env=env)
        run([str(paths.python), "-I", "-c", "import mlx.core as m; from triposr_mlx.pipeline import Pipeline; "
             "assert m.metal.is_available(); m.set_default_device(m.gpu); m.eval(m.ones((4,4)) @ m.ones((4,4)))"],
            env=env, cwd=paths.source)

    def arguments(self, prepared, output, settings, checkpoint):
        return [str(prepared["front"]), str(output), str(settings["resolution"]),
                str(settings["triangles"] if settings.get("simplify") else 0),
                str(settings["textureSize"] if settings.get("texture") else 0),
                "1" if settings.get("opaque") else "0"]

def get_engine(root, name):
    engines = {"single": TrellisMLXEngine, "multi": TrellisMultiViewEngine, "tripo": TripoSRMLXEngine}
    if name not in engines:
        raise ValueError("Unknown 3D engine.")
    return engines[name](root)
