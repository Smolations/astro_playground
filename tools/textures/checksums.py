"""SHA-256 list of the processed images in assets/static/images (#30).

The processed images are committed, so a fresh clone renders without
fetching from a dozen external sources. This list records exactly which bytes
are committed. It's in `sha256sum` format, so it can be checked on the host
with no tooling:

    cd assets/static/images && sha256sum -c SHA256SUMS

The fetch tool rewrites it at the end of every run, so any image a fetch
changes shows up in `git diff`. `fetch.py --verify` checks the images on disk
against it, and `fetch.py --check-sources` re-fetches into a scratch folder and
compares, to catch a source whose files have changed upstream.
"""

import hashlib
import os

NAME = "SHA256SUMS"


def _images(root):
    """Relative paths of every image under root, sorted (POSIX separators)."""
    found = []
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            if f == NAME or f.startswith(".raw_"):
                continue
            rel = os.path.relpath(os.path.join(dirpath, f), root)
            found.append(rel.replace(os.sep, "/"))
    return sorted(found)


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def compute(root):
    """{relative path: sha256} for every image under root."""
    return {rel: digest(os.path.join(root, rel)) for rel in _images(root)}


def read(root):
    """The recorded list as {relative path: sha256}; {} if there is none."""
    path = os.path.join(root, NAME)
    if not os.path.exists(path):
        return {}
    recorded = {}
    with open(path) as fh:
        for line in fh:
            line = line.rstrip("\n")
            if line:
                sha, rel = line.split("  ", 1)
                recorded[rel] = sha
    return recorded


def write(root, log=print):
    """Rewrite the list from the images on disk."""
    sums = compute(root)
    with open(os.path.join(root, NAME), "w") as fh:
        for rel, sha in sums.items():
            fh.write(f"{sha}  {rel}\n")
    log(f"checksums: {len(sums)} images listed in {os.path.join(root, NAME)}")
    return sums


def compare(recorded, actual, paths=None):
    """Differences between two {path: sha} maps, limited to `paths` if given:
    {missing: [...], changed: [...], extra: [...]}."""
    keys = set(paths) if paths is not None else set(recorded) | set(actual)
    return {
        "missing": sorted(k for k in keys if k in recorded and k not in actual),
        "changed": sorted(k for k in keys if k in recorded and k in actual and recorded[k] != actual[k]),
        "extra": sorted(k for k in keys if k in actual and k not in recorded),
    }
