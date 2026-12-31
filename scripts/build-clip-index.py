#!/usr/bin/env python3
"""Build a compact float16 512-dim CLIP matrix aligned with images/swipe/index.json.

Reads the source embeds-ViT-B-16.npz pools and writes:
  data/embeds512.bin  (N x 512 float16, L2-normalized, ~12 MB for 11,719 paintings)

Usage:
  python3 scripts/build-clip-index.py \
    --index ./images/swipe/index.json \
    --taste-dir ./embeddings \
    --out ./data/embeds512.bin
"""
import argparse
import json
import re
from pathlib import Path
import numpy as np

PREFIX = {
    'smk': 'smk',
    'nga': 'nga',
    'europeana': 'eu',
    'cle': 'cle',
    'tessarum': 'ts',
    'commons': 'wm',
}


def file_name(source: str, work_id: str) -> str:
    return f"{PREFIX[source]}-{re.sub(r'[^a-z0-9]+', '-', work_id.lower()).strip('-')}.jpg"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--index', required=True)
    parser.add_argument('--taste-dir', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    index = json.loads(Path(args.index).read_text('utf8'))
    items = index['items']
    files = [row[0] for row in items]

    lookup: dict[str, np.ndarray] = {}
    taste_dir = Path(args.taste_dir)
    for source in ('tessarum', 'smk', 'nga', 'europeana', 'cle', 'commons'):
        npz_path = taste_dir / source / 'embeds-ViT-B-16.npz'
        if not npz_path.exists():
            continue
        raw = np.load(npz_path, allow_pickle=True)['d'].item()
        for work_id, vec in raw.items():
            fname = file_name(source, str(work_id))
            if fname not in lookup:
                lookup[fname] = np.asarray(vec, dtype=np.float32)

    dims = 512
    matrix = np.zeros((len(files), dims), dtype=np.float32)
    missing = 0
    for i, fname in enumerate(files):
        vec = lookup.get(fname)
        if vec is None:
            missing += 1
            continue
        norm = float(np.linalg.norm(vec))
        matrix[i] = vec / norm if norm > 0 else vec

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    matrix.astype(np.float16).tofile(out_path)
    print(f'Wrote {out_path} ({len(files)} x {dims} float16, {out_path.stat().st_size:,} bytes, missing={missing})')
    print('New museum? Add its artists to server/shared/styles.ts: yarn styles:missing')


if __name__ == '__main__':
    main()
