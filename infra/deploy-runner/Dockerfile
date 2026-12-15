# appOS's deploy runner (README.md): one warm machine that deploys appOS's main on every push.
#   docker compose -f infra/deploy-runner/compose.yaml up -d --build
# The clone, node_modules and pnpm's store live in the /data volume, so a deploy installs only when the lockfile moved.
FROM node:26-bookworm-slim

# The repo's pnpm (its workflows' PNPM_VERSION), as its standalone binary.
ARG PNPM_VERSION=12.28.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && arch=$(dpkg --print-architecture | sed 's/amd64/x64/') \
  && mkdir -p /opt/pnpm \
  && curl -fsSL "https://registry.npmjs.org/@pnpm/exe.linux-$arch/-/exe.linux-$arch-$PNPM_VERSION.tgz" | tar xz -C /opt/pnpm --strip-components 1 \
  && ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm \
  && pnpm --version

# node fetches from root's mirror of the repo and from the Mac's clone (runner.mjs), neither its own: a local fetch
# passes no -c, so it's the system config.
RUN git config --system --add safe.directory /data/mirror.git \
  && git config --system --add safe.directory /host/appos.git
COPY known_hosts /app/known_hosts
COPY runner.mjs mirror-logs.mjs /app/

# The runner runs as root only to read /run/secrets (root's alone) and copy the build's output across; install and build
# run as uid 1001, sign and deploy as node (runner.mjs).
ENV PNPM_VERSION=$PNPM_VERSION DATA_DIR=/data LOG_DIR=/logs SECRETS_DIR=/run/secrets WRANGLER_SEND_METRICS=false
VOLUME /data
EXPOSE 8787
CMD ["node", "/app/runner.mjs"]
