# Images of HalterX (spec 6.9). Node and git only: HalterX and the pinned Halter core use no external package.
#
#   base     Node and git: the local Linux check (scripts/check-linux.mjs, context ci/).
#   release  base plus this HalterX copy in /opt/halterx (HALTERX_HOME): the image product pipelines run in
#            (ci/project.gitlab-ci.yml). Built from the repo root, which .dockerignore narrows to what HalterX runs:
#              docker build --target release -f ci/Dockerfile -t <registry>/<group>/halterx:v<version> .
FROM node:22-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
WORKDIR /work

FROM base AS release
COPY . /opt/halterx
ENV HALTERX_HOME=/opt/halterx
WORKDIR /builds
