#!/usr/bin/env python3
"""Read-only, reproducible Obsidian vault inventory for GitHub Actions."""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

def inventory(root: Path):
    root = root.resolve(strict=True)
    files = sorted((p for p in root.rglob("*") if p.is_file() and not p.is_symlink() and ".git" not in p.relative_to(root).parts), key=lambda p: p.relative_to(root).as_posix())
    manifest = {}
    extensions = Counter()
    link_counts = Counter()
    yaml_count = 0
    for p in files:
        rel = p.relative_to(root).as_posix()
        data = p.read_bytes()
        manifest[rel] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
        extensions[p.suffix.lower() or "<none>"] += 1
        if p.suffix.lower() == ".md":
            text = data.decode("utf-8-sig", errors="replace")
            yaml_count += int(text.startswith("---\n") or text.startswith("---\r\n"))
            link_counts["wikilink_openers"] += text.count("[[")
            link_counts["embed_openers"] += text.count("![[")
            link_counts["markdown_link_markers"] += text.count("](")
    return {
        "files": len(files),
        "markdown_files": extensions[".md"],
        "yaml_frontmatter_candidates": yaml_count,
        "extensions": dict(sorted(extensions.items())),
        "link_markers": dict(link_counts),
        "manifest": manifest,
        "limitations": ["Link markers are not resolved links; fenced code may contain examples.", "This inventory does not test parsing, reconstruction, rollback, or UI."]
    }

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("vault", type=Path)
    ap.add_argument("--output", type=Path, default=Path("vault-baseline.json"))
    args = ap.parse_args()
    if not args.vault.is_dir():
        ap.error("Vault directory does not exist")
    before = inventory(args.vault)
    after = inventory(args.vault)
    if before != after:
        raise SystemExit("Vault changed during read-only inventory")
    args.output.write_text(json.dumps(before, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in before.items() if k != "manifest"}, indent=2))
    print("Read-only SHA-256 manifest generated; original vault was not modified.")

if __name__ == "__main__":
    main()
