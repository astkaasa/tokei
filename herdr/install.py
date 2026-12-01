"""Install or update the standalone token mod in the current Herdr home."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile


def install(home):
    home = home.expanduser().resolve()
    root = Path(__file__).resolve().parents[1]
    source = root / "herdr" / "tokei-tokens"
    destination = home / "mods" / source.name
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        staged = Path(tmp) / source.name
        staged.mkdir()
        for name in ("collect.py", "main.js", "mod.json"):
            shutil.copyfile(source / name, staged / name)
        for name in ("usage.30s.py", "pricing.json", "pricing_overrides.json"):
            shutil.copyfile(root / name, staged / name)
        (staged / "python.js").write_text(
            "export const python = " + json.dumps(sys.executable) + ";\n", encoding="utf-8")
        if destination.exists():
            # Publish the entry point last. Preserve any extra files the host owns.
            for path in sorted(staged.iterdir(), key=lambda p: p.name == "main.js"):
                os.replace(path, destination / path.name)
        else:
            staged.rename(destination)
    return destination


if __name__ == "__main__":
    default = os.environ.get("HERDR_APP_HOME") or (
        Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "herdr-app")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=Path(default), help="Herdr app home")
    print(install(parser.parse_args().home))
