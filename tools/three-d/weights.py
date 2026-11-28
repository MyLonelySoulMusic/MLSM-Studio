"""Download pinned model files and verify their published content hashes."""
from __future__ import annotations

import argparse
import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

from common import EnginePaths, MODELS, U2NET_MD5, atomic_json, emit, expected_bytes, model_files

def checksum(path, expected):
    size = path.stat().st_size
    with path.open("rb") as file:
        if len(expected) == 40:
            digest = hashlib.sha1(f"blob {size}\0".encode("ascii"))
        else:
            digest = hashlib.new("md5" if len(expected) == 32 else "sha256")
        for chunk in iter(lambda: file.read(2**20), b""):
            digest.update(chunk)
    return digest.hexdigest() == expected

def install(root, engine, token):
    from huggingface_hub import get_hf_file_metadata, hf_hub_download, hf_hub_url
    from huggingface_hub.errors import HfHubHTTPError
    paths = EnginePaths(root.resolve(), engine)
    access = token or False
    for group in {"single": ("dino",), "multi": ("dino", "rmbg"), "tripo": ()}[engine]:
        model = MODELS[group]
        if all((paths.model_dir(model) / name).is_file() for name in model["files"]):
            continue
        try:
            get_hf_file_metadata(hf_hub_url(model["repo"], "config.json", revision=model["revision"]), token=access)
        except HfHubHTTPError as error:
            if error.response.status_code in (401, 403):
                raise RuntimeError(f"Access required for {model['repo']}. Request access on Hugging Face and save a read token in Keychain.") from None
            raise
    total = expected_bytes(engine)
    completed = 0
    receipt = {}
    for _, model, name, info in model_files(engine):
        label = f"{model['repo']}/{name}"
        path = paths.model_dir(model) / name
        valid = path.is_file() and path.stat().st_size == info["size"] and checksum(path, info["hash"])
        emit("download", message=("Verifying " if valid else "Downloading ") + label, completed=completed, total=total)
        if not valid:
            path = Path(hf_hub_download(model["repo"], name, revision=model["revision"],
                                       token=access, force_download=path.is_file()))
        if not path.is_file() or path.stat().st_size != info["size"] or (not valid and not checksum(path, info["hash"])):
            raise RuntimeError(f"Integrity verification failed for {label}.")
        completed += path.stat().st_size
        receipt[str(path.relative_to(paths.root))] = path.stat().st_size
        emit("download", message=f"Verified {label}", completed=completed, total=total)
    if engine in ("single", "tripo"):
        import pooch
        emit("download", message="Downloading or verifying the optional U²-Net background model", completed=completed, total=total)
        path = Path(pooch.retrieve("https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
                                  known_hash=f"md5:{U2NET_MD5}", path=paths.background, fname="u2net.onnx"))
        completed += path.stat().st_size
        receipt[str(path.relative_to(paths.root))] = path.stat().st_size
    if engine == "multi":
        for group in ("dino", "rmbg", "core", "sparse"):
            model = MODELS[group]
            refs = paths.model_dir(model).parent.parent / "refs"
            refs.mkdir(parents=True, exist_ok=True)
            (refs / "main").write_text(model["revision"])
    derived = {}
    if engine == "tripo":
        from common import read_json
        model = MODELS["tripo"]
        converted = paths.root / "converted"
        try:
            previous = read_json(paths.receipt)["derived"]
            source_hash = read_json(converted / "manifest.json")["checkpoint_sha256"]
            valid = source_hash == model["files"]["model.ckpt"]["hash"] and checksum(
                converted / "model.safetensors", previous["model.safetensors"])
        except (OSError, KeyError, ValueError):
            valid = False
        if not valid:
            emit("phase", message="Converting the verified TripoSR weights to MLX")
            candidate = paths.root / "converting"
            if candidate.exists():
                shutil.rmtree(candidate)
            subprocess.run([sys.executable, "-I", "-B", "-u", str(paths.source / "scripts/convert.py"),
                            "--checkpoint", str(paths.model_dir(model) / "model.ckpt"), "--output", str(candidate)],
                           cwd=paths.source, check=True)
            if converted.exists():
                shutil.rmtree(converted)
            candidate.rename(converted)
        for name in ("model.safetensors", "manifest.json"):
            path = converted / name
            receipt[str(path.relative_to(paths.root))] = path.stat().st_size
            with path.open("rb") as file:
                derived[name] = hashlib.file_digest(file, "sha256").hexdigest()
    atomic_json(paths.receipt, {"files": receipt, "derived": derived})
    emit("download", message="Model integrity verified", completed=completed, total=completed)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("engine")
    args = parser.parse_args()
    try:
        # This value lives only in memory and on the private stdin pipe.
        install(args.root, args.engine, sys.stdin.readline().strip())
    except Exception as error:
        emit("error", message=str(error))
        sys.exit(1)
