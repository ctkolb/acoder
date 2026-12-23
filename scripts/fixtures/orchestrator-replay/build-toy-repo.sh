#!/bin/sh
# Builds the toy repository of the replay fixture: build-toy-repo.sh <new folder> <number of commits, 1 to 4>.
# Fixed identities and dates, no hooks, no template and no user configuration, so the commit ids are the same on every machine.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
dest=$1
upto=$2
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME='Replay Fixture' GIT_AUTHOR_EMAIL='fixture@example.invalid'
export GIT_COMMITTER_NAME='Replay Fixture' GIT_COMMITTER_EMAIL='fixture@example.invalid'
mkdir "$dest"
git -C "$dest" init -q --template= -b fix/negative-limit
# No background work of git, ever: nothing starts after a commit that could create or remove a file under .git while the run folder is hashed.
git -C "$dest" config gc.auto 0
git -C "$dest" config gc.autoDetach false
git -C "$dest" config maintenance.auto false
n=1
while [ "$n" -le "$upto" ]; do
  cp -R "$here/toy/c$n/." "$dest/"
  case $n in
    1) message='Base: limit() returns its argument' ;;
    2) message='Tests: a negative limit is refused' ;;
    3) message='Guard: limit() refuses a negative value' ;;
    4) message='Fix: limit() refuses a value that is not a number' ;;
  esac
  GIT_AUTHOR_DATE="2026-01-0${n}T12:00:00+0000" GIT_COMMITTER_DATE="2026-01-0${n}T12:00:00+0000" \
    git -C "$dest" add -A
  GIT_AUTHOR_DATE="2026-01-0${n}T12:00:00+0000" GIT_COMMITTER_DATE="2026-01-0${n}T12:00:00+0000" \
    git -C "$dest" -c commit.gpgsign=false commit -q -m "$message"
  n=$((n + 1))
done
