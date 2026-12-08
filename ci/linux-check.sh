#!/bin/sh
# Runs every HalterX check on Linux, on a copy of the repo mounted at /src (read-only).
# The steps are those of ci/self-check.mjs (the same on every OS).
# Called by scripts/check-linux.mjs.
set -u
cp -a /src/. /work
cd /work
# The copy comes from a Windows working tree: normalize line endings the way git would on commit,
# then stage everything, so the fast gate sees exactly what a commit of this tree would contain.
git config core.autocrlf input
git add -A
# Halter's own tests commit in temp repos and expect a git identity, as on a developer machine (the gate does not need it).
git config --global user.name "halterx-linux-check"
git config --global user.email "linux-check@example.com"
node ci/self-check.mjs
