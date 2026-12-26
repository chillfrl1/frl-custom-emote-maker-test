#!/bin/sh
# Vercel build step for this project.
#
# The Vercel project is not linked to GitHub (linking needs a GitHub login
# connection on the Vercel account), so instead of uploading a hand-copied bundle
# this script downloads this branch's source tarball and builds it there. Building
# from the repo guarantees the deployed files are exactly what `npm run build`
# produces locally, which is also why the uploaded bundle drifted out of sync.
#
# Vercel runs this in the project root with `installCommand` set to `true` (a no-op),
# because there is no package.json there. The real install and build happen in $WORK,
# and the result is copied back to ./dist for Vercel to serve.
#
# Deploy with: upload this file as `build.sh`, then create a deployment with
#   buildCommand = "sh build.sh", installCommand = "true",
#   outputDirectory = "dist", framework = "vite".
set -e

REPO="chillfrl1/frl-custom-emote-maker-test"
REF="refs/heads/arena/61ca4baf-frl-custom-emote-maker-test"
WORK=/tmp/frl-emote-src

curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" -o /tmp/frl-emote-src.tgz
rm -rf "$WORK"
mkdir -p "$WORK"
tar -xzf /tmp/frl-emote-src.tgz -C "$WORK" --strip-components=1

cd "$WORK"
npm install --no-audit --no-fund
npm run build

cd -
rm -rf dist
cp -R "$WORK/dist" ./dist
