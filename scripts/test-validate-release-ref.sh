#!/usr/bin/env bash
set -euo pipefail

validator=$(cd "$(dirname "$0")" && pwd)/validate-release-ref.sh
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT
cd "$tmpdir"
git init -q
git config user.name 'Release validation test'
git config user.email 'release-test@example.invalid'

commit() {
  printf '%s\n' "$1" > content
  git add content
  git commit -qm "$1"
  git rev-parse HEAD
}

expect_rejected() {
  if bash "$validator" "$1" >/dev/null 2>&1; then
    echo "Unexpectedly accepted: $1" >&2
    exit 1
  fi
}

base=$(commit base)
git tag '@amplitude/experiment-js-client@1.2.3' "$base"
untagged=$(commit untagged)
git checkout -qb untrusted "$base"
untrusted=$(commit untrusted)
git tag '@amplitude/experiment-tag@1.2.3' "$untrusted"
git checkout -q -
git tag unrelated "$untagged"

bash "$validator" "$base"
expect_rejected "$untagged"
expect_rejected "$untrusted"
expect_rejected "${base:0:7}"
expect_rejected 'HEAD'
expect_rejected '0000000000000000000000000000000000000000'

git tag '@amplitude/experiment-tag@1.2.4-beta.1' "$untagged"
bash "$validator" "$untagged"
echo 'Release ref validation tests passed.'
