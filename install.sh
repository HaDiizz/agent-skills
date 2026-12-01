#!/usr/bin/env bash
set -eu

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target_dir="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"

mkdir -p "$target_dir"

installed=0
skipped=0

for skill_md in "$repo_dir"/*/SKILL.md; do
  [ -e "$skill_md" ] || continue
  skill_dir="$(dirname "$skill_md")"
  name="$(basename "$skill_dir")"
  link="$target_dir/$name"

  if [ -L "$link" ] && [ "$(readlink "$link")" = "$skill_dir" ]; then
    echo "ok       $name (already linked)"
    installed=$((installed + 1))
    continue
  fi

  if [ -e "$link" ] || [ -L "$link" ]; then
    echo "skipped  $name ($link already exists and is not this repo's link)"
    skipped=$((skipped + 1))
    continue
  fi

  ln -s "$skill_dir" "$link"
  echo "linked   $name -> $skill_dir"
  installed=$((installed + 1))
done

echo "done: $installed installed, $skipped skipped, target $target_dir"
[ "$skipped" -eq 0 ]
