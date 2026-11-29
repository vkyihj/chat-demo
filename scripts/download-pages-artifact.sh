#!/usr/bin/env bash
# 下载 GitHub Actions 构建出的 GitHub Pages 静态产物。
#
# 默认仓库取 origin，默认输出到仓库根目录的 artifacts/（已在 .gitignore 中）。
# 用法示例：
#   scripts/download-pages-artifact.sh
#   scripts/download-pages-artifact.sh --commit 7150614 --zip --sha256
#   scripts/download-pages-artifact.sh --run-id 46232368109 --zip
set -euo pipefail

repo=""
workflow="Deploy GitHub Pages"
branch="main"
artifact="github-pages"
out_dir=""
name="chat-demo"
run_id=""
commit=""
wait_for_run=1
make_zip=0
want_sha=0

usage() {
  cat <<'EOF'
下载 GitHub Pages 静态产物（来自 GitHub Actions 的 github-pages artifact）。

选项：
  -R, --repo <owner/name>   仓库，默认从 origin 推断
  -W, --workflow <name>     工作流名称，默认 "Deploy GitHub Pages"
  -b, --branch <branch>     分支，默认 main
  -r, --run-id <id>         指定运行 ID
  -c, --commit <sha>        指定提交，取该提交最近一次运行（优先于 branch）
  -a, --artifact <name>     artifact 名称，默认 github-pages
  -o, --out-dir <dir>       输出目录，默认 <仓库>/artifacts
  -n, --name <name>         产物目录名前缀，默认 chat-demo
      --no-wait             运行尚未完成时不等待，直接退出
      --zip                 解压后额外生成同名 .zip
      --sha256              计算 ZIP 的 SHA-256（隐含 --zip）
  -h, --help                显示帮助

输出：末尾打印 DEST= / ZIP= / SHA256= / RUN= / COMMIT=，便于脚本解析。

依赖：gh（已登录或设置 GH_TOKEN）、curl、unzip、tar、可选 zip / sha256sum。
EOF
}

die() {
  echo "错误：$*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    -R|--repo) repo="${2:?缺少仓库参数}"; shift 2 ;;
    -W|--workflow) workflow="${2:?缺少工作流名称}"; shift 2 ;;
    -b|--branch) branch="${2:?缺少分支名}"; shift 2 ;;
    -r|--run-id) run_id="${2:?缺少运行 ID}"; shift 2 ;;
    -c|--commit) commit="${2:?缺少提交 SHA}"; shift 2 ;;
    -a|--artifact) artifact="${2:?缺少 artifact 名称}"; shift 2 ;;
    -o|--out-dir) out_dir="${2:?缺少输出目录}"; shift 2 ;;
    -n|--name) name="${2:?缺少产物名前缀}"; shift 2 ;;
    --no-wait) wait_for_run=0; shift ;;
    --zip) make_zip=1; shift ;;
    --sha256) want_sha=1; make_zip=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（用 --help 查看用法）" ;;
  esac
done

command -v gh >/dev/null 2>&1 || die "未找到 gh，请先安装 GitHub CLI"
if [ -z "${GH_TOKEN:-}" ]; then
  gh auth status >/dev/null 2>&1 || die "gh 未登录，请先运行 gh auth login"
fi
command -v curl >/dev/null 2>&1 || die "未找到 curl"
command -v unzip >/dev/null 2>&1 || die "未找到 unzip"
command -v tar >/dev/null 2>&1 || die "未找到 tar"

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
if [ -z "$repo" ]; then
  url="$(git remote get-url origin 2>/dev/null || true)"
  case "$url" in
    git@github.com:*) repo="${url#git@github.com:}" ;;
    https://github.com/*) repo="${url#https://github.com/}" ;;
    ssh://git@github.com/*) repo="${url#ssh://git@github.com/}" ;;
    *) die "无法从 origin 推断仓库，请用 --repo owner/name" ;;
  esac
  repo="${repo%.git}"
fi
[ -n "$out_dir" ] || out_dir="$root/artifacts"
mkdir -p "$out_dir"
case "$out_dir" in
  /*) ;;
  *) out_dir="$PWD/$out_dir" ;;
esac

run_json() {
  gh run view "$1" -R "$repo" --json status,conclusion,headSha,url \
    --jq '[.status,.conclusion,.headSha,.url] | @tsv'
}

# 1) 选定运行
if [ -n "$run_id" ]; then
  info="$(run_json "$run_id")" || die "未找到运行 $run_id"
elif [ -n "$commit" ]; then
  info="$(gh run list -R "$repo" --workflow "$workflow" --commit "$commit" --limit 1 \
    --json databaseId,status,conclusion,headSha,url \
    --jq '.[0] | [.databaseId,.status,.conclusion,.headSha,.url] | @tsv' 2>/dev/null || true)"
  [ -n "$info" ] || die "未找到提交 $commit 的 $workflow 运行记录"
  IFS=$'\t' read -r run_id _ _ _ _ <<<"$info"
  info="$(run_json "$run_id")"
else
  info="$(gh run list -R "$repo" --workflow "$workflow" --branch "$branch" --limit 1 \
    --json databaseId,status,conclusion,headSha,url \
    --jq '.[0] | [.databaseId,.status,.conclusion,.headSha,.url] | @tsv' 2>/dev/null || true)"
  [ -n "$info" ] || die "未找到 $repo 的 $workflow 运行记录"
  IFS=$'\t' read -r run_id _ _ _ _ <<<"$info"
  info="$(run_json "$run_id")"
fi
IFS=$'\t' read -r status conclusion head_sha run_url <<<"$info"

# 2) 等待完成
if [ "$status" != "completed" ]; then
  if [ "$wait_for_run" -eq 0 ]; then
    die "运行 $run_id 仍在进行（$status），已按 --no-wait 退出：$run_url"
  fi
  echo "等待运行 $run_id 完成：$run_url"
  deadline=$((SECONDS + 900))
  while [ "$status" != "completed" ]; do
    [ "$SECONDS" -lt "$deadline" ] || die "等待运行超时：$run_url"
    sleep 10
    IFS=$'\t' read -r status conclusion head_sha run_url <<<"$(run_json "$run_id")"
  done
fi
[ "$conclusion" = "success" ] || die "运行结论为 $conclusion，不下载：$run_url"

short_sha="$(printf '%s' "$head_sha" | cut -c1-7)"
stamp="$(date +%Y%m%d-%H%M%S)"
dest="$out_dir/$name-$short_sha-$stamp"

# 3) 找到未过期的 artifact
art_id="$(gh api "repos/$repo/actions/runs/$run_id/artifacts" \
  --jq ".artifacts[] | select(.name == \"$artifact\" and .expired == false) | .id" | head -1)"
[ -n "$art_id" ] || die "运行 $run_id 中没有可用的 $artifact（可能已过期）"

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/pages-artifact.XXXXXX")"
cleanup() { rm -rf "$tmp_dir"; }
trap cleanup EXIT

echo "下载 artifact：$artifact（运行 $run_id，提交 $short_sha）"
token="${GH_TOKEN:-$(gh auth token)}"
curl -fsSL --retry 3 --retry-delay 2 \
  -H "Authorization: Bearer $token" \
  "https://api.github.com/repos/$repo/actions/artifacts/$art_id/zip" \
  -o "$tmp_dir/artifact.zip"
unzip -q "$tmp_dir/artifact.zip" -d "$tmp_dir"

tar_file="$tmp_dir/artifact.tar"
[ -f "$tar_file" ] || die "artifact 中未找到 artifact.tar：$tmp_dir"

mkdir -p "$dest"
# Android 共享存储不支持改属主/权限/时间戳，保留对应参数以便在 Termux 下直接可用。
tar -xf "$tar_file" -C "$dest" --touch --no-same-owner --no-same-permissions
[ -f "$dest/index.html" ] || die "解压后未找到 index.html，产物结构可能已变化：$dest"

zip_path=""
sha=""
if [ "$make_zip" -eq 1 ]; then
  command -v zip >/dev/null 2>&1 || die "启用了 --zip，但未找到 zip 命令"
  zip_path="$dest.zip"
  (cd "$dest" && zip -qr "$zip_path" .)
  if [ "$want_sha" -eq 1 ]; then
    command -v sha256sum >/dev/null 2>&1 || die "启用了 --sha256，但未找到 sha256sum"
    sha="$(sha256sum "$zip_path" | cut -d' ' -f1)"
    printf '%s  %s\n' "$sha" "$(basename "$zip_path")" > "$zip_path.sha256"
  fi
fi

file_count="$(find "$dest" -type f | wc -l | tr -d ' ')"
echo
echo "DEST=$dest"
[ -n "$zip_path" ] && echo "ZIP=$zip_path"
[ -n "$sha" ] && echo "SHA256=$sha"
echo "FILES=$file_count"
echo "RUN=$run_url"
echo "COMMIT=$head_sha"
