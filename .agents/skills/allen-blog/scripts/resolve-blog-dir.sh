#!/usr/bin/env bash
set -euo pipefail

is_allen_blog_repo() {
  local dir="$1"
  [ -n "$dir" ] && [ -f "$dir/package.json" ] && \
    grep -Eq '"name"[[:space:]]*:[[:space:]]*"allen-blog"' "$dir/package.json"
}

print_canonical() {
  (cd -P "$1" 2>/dev/null && pwd)
}

# 1. Explicit env override
if [ -n "${ALLEN_BLOG_DIR:-}" ] && is_allen_blog_repo "$ALLEN_BLOG_DIR"; then
  print_canonical "$ALLEN_BLOG_DIR"
  exit 0
fi

# 2. Derive Git root from this script's real path (works through global symlinks)
SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
GIT_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null || true)"
if is_allen_blog_repo "$GIT_ROOT"; then
  print_canonical "$GIT_ROOT"
  exit 0
fi

# 3. Fallback common clone locations
for candidate in \
  "$HOME/code/XiaoYu994.github.io" \
  "$HOME/code/by-allen.github.io" \
  "$HOME/XiaoYu994.github.io" \
  "$HOME/by-allen.github.io"
do
  if is_allen_blog_repo "$candidate"; then
    print_canonical "$candidate"
    exit 0
  fi
done

echo "allen-blog repository not found. Set ALLEN_BLOG_DIR or output Markdown directly for Pages CMS." >&2
exit 1
