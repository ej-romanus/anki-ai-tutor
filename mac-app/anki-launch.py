"""Runs anki-headless.py with an Anki this Mac already has (see HeadlessAnki.swift).

Anki.app (25.07+) is a Briefcase app: its own `anki` package is split between
Contents/Resources/app/anki (the launcher, with __init__) and
Contents/Resources/app_packages/anki (the library). When OSR_ANKI_APP_PACKAGES is set, this joins
the two so `import anki.collection` works, then runs the script. Nothing in Anki.app is changed.

  anki-launch.py --probe                     prints "ok" if anki.collection imports
  anki-launch.py anki-headless.py worker     runs the worker
"""
import os
import runpy
import sys

pkgs = os.environ.get("OSR_ANKI_APP_PACKAGES", "")
if pkgs:
    import anki  # noqa: E402  (Anki.app's launcher half)

    lib = os.path.join(pkgs, "anki")
    if lib not in anki.__path__:
        anki.__path__.append(lib)
    if pkgs not in sys.path:
        sys.path.append(pkgs)

if len(sys.argv) > 1 and sys.argv[1] == "--probe":
    import anki.collection  # noqa: F401,E402

    print("ok")
    sys.exit(0)

if len(sys.argv) < 2:
    sys.exit("usage: anki-launch.py SCRIPT [ARGS...]")
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")
