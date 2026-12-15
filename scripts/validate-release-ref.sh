#!/usr/bin/env bash
set -euo pipefail

ref=${1-}
if [[ ! $ref =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Recovery requires a full lowercase commit SHA.' >&2
  exit 1
fi

if ! git cat-file -e "$ref^{commit}" || ! git merge-base --is-ancestor "$ref" HEAD; then
  echo 'Recovery commit must be reachable from the checked-out main commit.' >&2
  exit 1
fi

# Lerna uses package-name@semver tags for its independent versioning mode.
tags=$(git tag --points-at "$ref")
if ! grep -Eq '^@amplitude/(analytics-connector|experiment-js-client|experiment-core|experiment-tag|experiment-plugin-segment)@[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' <<< "$tags"; then
  echo 'Recovery commit must have an Experiment package release tag.' >&2
  exit 1
fi
