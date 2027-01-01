#!/usr/bin/env bash
# 在 Ubuntu VPS 预检并写入版本目录，零中断验证后再原子切换
set -euo pipefail
umask 077
name=${1:?请指定版本名}
[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || exit 2
target="/opt/dead-spin/releases/$name"
if [[ -e "$target" || -L "$target" ]]; then
  echo "版本已存在: $target" >&2
  exit 1
fi
cd "$HOME/dead-spin-stage"
sha256sum --check --strict release.sha256
scratch=$(mktemp -d "$PWD/test.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir -m 0700 "$scratch/app"
tar xzf release.tgz -C "$scratch/app" --no-same-owner --no-same-permissions
cd "$scratch/app"
pnpm install --prod --ignore-scripts --frozen-lockfile
NODE_ENV=production node --input-type=module -e '
  const { startServer } = await import("./dist-server/server/index.js");
  const srv = await startServer(0, "127.0.0.1");
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    const health = await (await fetch(base + "/health")).json();
    const html = await (await fetch(base + "/")).text();
    if (!health.ready || !html.includes("空膛加注")) throw new Error("预检未通过");
  } finally {
    await srv.close();
  }
'
sudo -n mkdir -p /opt/dead-spin/releases
sudo -n rsync -a --chown=root:root --chmod=D755,F644 ./ "$target/"
echo "预检通过，已写入 $target；运行以下命令原子上线："
echo "sudo -n ln -sfn $target /opt/dead-spin/current && sudo -n systemctl restart dead-spin"
