#!/usr/bin/env bash
# Build the two macOS Studio packages on the maintainer's Mac and upload them
# to the tag's GitHub release draft, where the macos-local CI job collects them.
#
# Usage: bash scripts/build-macos-release.sh studio-v2.66.9 [--keep-cache] [--purge-builder-cache]
#
# Needs: Go 1.26+, Node 24, pnpm 10, Xcode CLT, gh (authenticated).
# Everything happens in a detached git worktree so the current checkout is
# untouched; temporary build data and the electron-builder cache are removed
# on exit unless --keep-cache is passed.
set -euo pipefail

die() { echo "ERROR: $*" >&2; exit 1; }
info() { echo "[*] $*"; }

TAG="${1:-}"
KEEP_CACHE=0
PURGE_BUILDER_CACHE=0
for arg in "${@:2}"; do
  case "$arg" in
    --keep-cache) KEEP_CACHE=1 ;;
    --purge-builder-cache) PURGE_BUILDER_CACHE=1 ;;
    *) die "unknown option: $arg" ;;
  esac
done
[[ "$TAG" =~ ^studio-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$ ]] ||
  die "usage: bash scripts/build-macos-release.sh studio-vMAJOR.MINOR.PATCH[-PRERELEASE] [--keep-cache] [--purge-builder-cache]"
VERSION="${TAG#studio-}"
DIST_VERSION="${VERSION#v}"

[ "$(uname -s)" = "Darwin" ] || die "this script builds macOS packages and must run on a Mac"
# Homebrew's node@24 is keg-only: prefer it over an older node earlier in PATH.
if [ -x "/opt/homebrew/opt/node@24/bin/node" ]; then
  export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
fi
command -v go >/dev/null || die "go is missing"
command -v node >/dev/null || die "node 24 is missing"
command -v pnpm >/dev/null || die "pnpm 10 is missing"
command -v gh >/dev/null || die "gh CLI is missing (brew install gh && gh auth login)"
command -v codesign >/dev/null || die "Xcode Command Line Tools are missing"
gh auth status >/dev/null 2>&1 || die "gh is not authenticated (gh auth login)"

node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" = "24" ] || die "Node 24 is required (workflow uses 24, found $node_major)"
pnpm_major="$(pnpm -v | cut -d. -f1)"
[ "$pnpm_major" = "10" ] || die "pnpm 10 is required (found $(pnpm -v))"

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/rx-macos-release.XXXXXX")"
WORK="$TMP/work"
cleanup() {
  if [ -d "$WORK" ]; then
    git worktree remove --force "$WORK" >/dev/null 2>&1 || true
  fi
  if [ "$KEEP_CACHE" -eq 0 ]; then
    rm -rf "$TMP"
    info "已清理本次构建的 worktree 与临时产物"
  else
    info "已保留临时目录与缓存: $TMP"
  fi
  if [ "$PURGE_BUILDER_CACHE" -eq 1 ] && [ -d "$HOME/Library/Caches/electron-builder" ]; then
    du -sh "$HOME/Library/Caches/electron-builder" 2>/dev/null || true
    rm -rf "$HOME/Library/Caches/electron-builder"
    info "已清理 electron-builder 下载缓存"
  fi
}
trap cleanup EXIT

info "校验 tag 与发布说明"
# Fetch only the branch and the requested tag: `--tags` pulls every historical
# tag and can hit "unexpected disconnect while reading sideband packet" here.
git fetch origin "refs/heads/studio:refs/remotes/origin/studio" "refs/tags/$TAG:refs/tags/$TAG" --quiet
git merge-base --is-ancestor "refs/tags/$TAG^{commit}" origin/studio || die "$TAG is not on studio history"
git cat-file -e "refs/tags/$TAG:release-notes/studio/$DIST_VERSION.md" || die "release-notes/studio/$DIST_VERSION.md missing in $TAG"

info "检出 $TAG 到独立 worktree"
git worktree add --detach "$WORK" "refs/tags/$TAG" >/dev/null

export NODE_OPTIONS=""
if (echo > /dev/tcp/127.0.0.1/6616) >/dev/null 2>&1; then
  export HTTP_PROXY="http://127.0.0.1:6616"
  export HTTPS_PROXY="http://127.0.0.1:6616"
  export http_proxy="$HTTP_PROXY"
  export https_proxy="$HTTPS_PROXY"
  export NODE_USE_ENV_PROXY=1
  info "使用本机代理 127.0.0.1:6616"
fi

# Same zero-config self-hosted endpoints as release-studio.yml, so the locally
# built macOS packages behave identically to the hosted Linux/Windows ones.
export VITE_ACCOUNTS_API="https://liiy523.site:18443/accounts"
export VITE_REMOTE_GATEWAY="wss://liiy523.site:18443"
export VITE_REMOTE_HOME="https://liiy523.site:18443/remote/"
export REASONIX_HOST_LDFLAGS="-X reasonix/internal/platform/account.DefaultBaseURL=https://liiy523.site:18443/accounts -X reasonix/internal/platform/remotecloud.DefaultRelayURL=wss://liiy523.site:18443 -X reasonix/internal/frontend/serve.remoteHomeDefault=https://liiy523.site:18443/remote/ -X reasonix/internal/platform/update.StudioCatalog=https://liiy523.site:18443/update/studio-versions.json -X reasonix/internal/platform/update.StudioMirror=https://liiy523.site:18443/update -X reasonix/internal/platform/update.StudioChunks=https://liiy523.site:18443/update/studio/chunks -X reasonix/internal/platform/update.StudioNotesBase=https://liiy523.site:18443/update/release-notes/studio"
export REASONIX_UPDATE_PUBKEY="$WORK/desktop/electron/packaging/selfhost-pubkey.txt"

info "构建前端 SPA"
(cd "$WORK/desktop/frontend-next" && pnpm install --frozen-lockfile && pnpm build)

info "构建 universal host 内核"
(cd "$WORK/desktop/electron" && REASONIX_VERSION="$VERSION" pnpm install --frozen-lockfile && pnpm run build:host)

HAS_APPLE=0
if [ -n "${APPLE_CERT_P12:-}" ] && [ -n "${APPLE_API_KEY_ID:-}" ] && [ -n "${APPLE_API_ISSUER_ID:-}" ]; then
  HAS_APPLE=1
  info "导入 Apple Developer ID 证书并公证"
  KEYCHAIN="$TMP/signing.keychain-db"
  KEYCHAIN_PASS="$(uuidgen)"
  security create-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN"
  security set-keychain-settings -lut 21600 "$KEYCHAIN"
  security unlock-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN"
  echo "$APPLE_CERT_P12" | base64 --decode > "$TMP/cert.p12"
  security import "$TMP/cert.p12" -k "$KEYCHAIN" -P "$APPLE_CERT_PASSWORD" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASS" "$KEYCHAIN" >/dev/null
  existing_keychains=()
  while IFS= read -r keychain; do
    [ -n "$keychain" ] && existing_keychains+=("$keychain")
  done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
  security list-keychains -d user -s "$KEYCHAIN" "${existing_keychains[@]}"
  echo "${APPLE_API_KEY_P8:-}" | base64 --decode > "$TMP/notary.p8"
  rm -f "$TMP/cert.p12"
fi

for spec in "arm64:arm64" "x64:amd64"; do
  ebarch="${spec%%:*}"
  release_arch="${spec##*:}"
  info "打包 darwin/$release_arch"
  (
    cd "$WORK/desktop/electron"
    pnpm exec electron-builder --dir "--$ebarch" -c.extraMetadata.version="$DIST_VERSION"
    app_dir="dist/mac"
    [ "$ebarch" = "arm64" ] && app_dir="dist/mac-arm64"
    app="$(cd "$WORK" && find "$app_dir" -maxdepth 1 -name '*.app' | sort | head -1)"
    [ -n "$app" ] || die "no .app produced in $app_dir for $ebarch"
    if [ "$HAS_APPLE" -eq 1 ]; then
      ditto -c -k --keepParent "$WORK/$app" "$TMP/notarize-$ebarch.zip"
      xcrun notarytool submit "$TMP/notarize-$ebarch.zip" \
        --key "$TMP/notary.p8" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID" --wait
      xcrun stapler staple "$WORK/$app"
      xcrun stapler validate "$WORK/$app"
    fi
    pnpm exec electron-builder --prepackaged "../../$app" "--$ebarch" -c.extraMetadata.version="$DIST_VERSION"
  )
done

info "校验四个 macOS 产物"
FILES=()
for arch in amd64 arm64; do
  for ext in dmg zip; do
    f="$WORK/dist/ReasonixStudio-darwin-$arch.$ext"
    [ -s "$f" ] || die "missing or empty $f"
    FILES+=("$f")
  done
done

info "上传到 GitHub Release draft $TAG"
if ! gh release view "$TAG" >/dev/null 2>&1; then
  gh release create "$TAG" --draft --title "Reasonix Studio $VERSION" \
    --notes "macOS packages are being built locally; this draft is completed by the release workflow."
fi
gh release upload "$TAG" "${FILES[@]}" --clobber

echo
echo "=== macOS 打包上传完成 ==="
echo "Release: $TAG (draft，等待 CI 的 macos-local 收集并发布)"
printf '  %s\n' "${FILES[@]#$WORK/dist/}"
echo
echo "如需顺带清理 electron-builder 下载缓存（~/Library/Caches/electron-builder），重新执行时加 --purge-builder-cache"
