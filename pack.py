"""Validate the binaries and preserve executable modes when packing on Windows."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

root = Path(__file__).resolve().parent
os.chdir(root)
subprocess.run([sys.executable, "verify-binaries.py"], check=True)
manifest = json.loads(Path("binaries.json").read_text())
executables = {"package/smap.cjs"} | {"package/bin/" + name for name in manifest}
Path(".work").mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=".work") as tmp:
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    subprocess.run([npm, "pack", "--offline", "--silent", "--ignore-scripts",
                    "--pack-destination", tmp], check=True)
    src, = Path(tmp).glob("*.tgz")
    output = Path(tmp) / "normalized.tgz"
    with tarfile.open(src) as raw, tarfile.open(output, "w:gz") as archive:
        missing = executables.difference(raw.getnames())
        if missing:
            raise ValueError(f"Missing executables: {missing}")
        for member in raw:
            if member.name in executables:
                member.mode = 0o755
            archive.addfile(member, raw.extractfile(member) if member.isfile() else None)
    output.replace(root / src.name)
