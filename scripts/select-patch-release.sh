#!/usr/bin/env bash
set -euo pipefail

main_sha=$1
release_sha=$2
if ! git merge-base --is-ancestor "$release_sha" "$main_sha"; then
  echo "Skipping release because $release_sha is no longer in main's history." >&2
  exit 0
fi

stable_tag='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
release_rows=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
  --jq '.[] | [.tag_name, (.draft or .prerelease)] | @tsv')
declare -A published=() reserved=()
while IFS=$'\t' read -r tag unpublished; do
  [[ "$tag" =~ $stable_tag ]] || continue
  reserved[$tag]=1
  if [[ "$unpublished" == false ]]; then
    published[$tag]=1
  fi
done <<< "$release_rows"

baseline=
main_tags=$(git tag --merged "$main_sha" --sort=-version:refname)
while IFS= read -r tag; do
  [[ "$tag" =~ $stable_tag && ${published[$tag]:-} ]] || continue
  if [[ -z "$baseline" ]]; then
    baseline=$tag
  fi
  if git merge-base --is-ancestor "$release_sha" "refs/tags/$tag"; then
    echo "Skipping release because $tag already contains $release_sha." >&2
    exit 0
  fi
done <<< "$main_tags"

if [[ -z "$baseline" ]]; then
  echo "No published stable vMAJOR.MINOR.PATCH release found in main's history." >&2
  exit 1
fi
if ! git merge-base --is-ancestor "refs/tags/$baseline" "$release_sha"; then
  echo "Skipping release because $release_sha no longer follows $baseline." >&2
  exit 0
fi

series=${baseline%.*}
patch=${baseline##*.}
while true; do
  patch=$((patch + 1))
  tag="$series.$patch"
  [[ ${reserved[$tag]:-} ]] && continue

  tag_ref="refs/tags/$tag"
  if ! git show-ref --verify --quiet "$tag_ref" ||
    [[ "$(git rev-parse --verify --quiet "$tag_ref^{commit}")" == "$release_sha" ]]; then
    printf '%s\n' "$tag"
    exit 0
  fi
done
