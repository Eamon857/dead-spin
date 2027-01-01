#!/usr/bin/env bash
# 打包纯净的《空膛加注 / DEAD SPIN》VPS 发布包
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
target=${1:?请指定全新发布目录}
if [[ -e "$target" || -L "$target" ]]; then
  echo "目标目录已存在，请换一个目录名" >&2
  exit 1
fi
mkdir -p "$(dirname "$target")"
mkdir -m 0700 "$target"
target=$(cd "$target" && pwd)

pnpm run build
stage=$(mktemp -d "$target/stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT

cp -R dist-client dist-server package.json pnpm-lock.yaml pnpm-workspace.yaml "$stage/"
python3 - "$stage" "$target" <<'PY'
from pathlib import Path
from hashlib import sha256
import sys, tarfile

stage, target = map(Path, sys.argv[1:])
allowed = {'.html', '.js', '.css', '.json', '.svg', '.png', '.webp', '.woff2', '.mp3', '.txt', '.yaml', '.d.ts'}
archive = target / 'release.tgz'
count = 0
with tarfile.open(archive, 'w:gz') as out:
    for p in sorted(stage.rglob('*')):
        if p.is_dir() or p.name == '.DS_Store':
            continue
        rel = p.relative_to(stage)
        if not p.is_file() or p.is_symlink():
            raise ValueError(f'不允许的符号链接: {rel}')
        if p.suffix not in allowed and not p.name.endswith('.d.ts'):
            raise ValueError(f'未授权的文件类型: {rel}')
        out.add(p, arcname=rel.as_posix(), recursive=False)
        count += 1

digest = sha256(archive.read_bytes()).hexdigest()
(target / 'release.sha256').write_text(f'{digest}  release.tgz\n')
print(f'[DEAD SPIN] Packed {count} files -> {archive} ({archive.stat().st_size:,} bytes, SHA256 {digest})')
PY
