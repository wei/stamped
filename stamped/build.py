"""stamped-build --city <city>: runs cities/<city>/build.py."""
import argparse
import importlib.util
import json

from stamped.city import CITIES


def load_builder(city):
    spec = importlib.util.spec_from_file_location(f"cities_{city}_build", CITIES / city / "build.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-build")
    ap.add_argument("--city", required=True)
    ap.add_argument("--src", help="training snapshot dir (default $STAMPED_TRAIN/<city>)")
    ap.add_argument("--out", help="rules dir (default cities/<city>/rules)")
    a = ap.parse_args(argv)
    print(json.dumps(load_builder(a.city).build(a.src, a.out)))


if __name__ == "__main__":
    main()
