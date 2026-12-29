# Alto's deploy runner (README.md): one warm machine that deploys Alto's main on every push.
#   docker compose -f infra/deploy-runner/compose.yaml up -d --build
# The clone, node_modules and pnpm's store live in the /data volume, so a deploy installs only when the lockfile moved.
FROM node:26-bookworm-slim

# The repo's pnpm (its workflows' PNPM_VERSION), as its standalone binary, by the hash .github/actions/setup pins. Chromium: scripts/verify-live.mjs loads
# alto-os.com in it after each promote (without it, that check only fetches).
ARG PNPM_VERSION=12.30.1
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl chromium \
  && rm -rf /var/lib/apt/lists/* \
  && arch=$(dpkg --print-architecture | sed 's/amd64/x64/') \
  && mkdir -p /opt/pnpm \
  && case "$PNPM_VERSION-$arch" in \
    12.30.1-x64) want="WMPwIwsKex7d1yHcJt+cbaDV3cgqG26kVf3+0D4lk0UbjdPwi2OpTh2lj7XaeC9yLvcY4ymwwDaK6P+TLrP5aQ==" ;; \
    12.30.1-arm64) want="3SiAKy6D4+Fs7jy3xNIdL1bt1Ag9DD8K5FGBhEV5ouMZXJ8XBcBEdqZrdypwoU3r58m/nd9qy9pRkaMwnapeRg==" ;; \
    *) echo "no pinned hash for pnpm $PNPM_VERSION on $arch" >&2; exit 1 ;; esac \
  && curl -fsSL "https://registry.npmjs.org/@pnpm/exe.linux-$arch/-/exe.linux-$arch-$PNPM_VERSION.tgz" -o /tmp/pnpm.tgz \
  && [ "$(node -p 'require("crypto").createHash("sha512").update(require("fs").readFileSync("/tmp/pnpm.tgz")).digest("base64")')" = "$want" ] \
  && tar xzf /tmp/pnpm.tgz -C /opt/pnpm --strip-components 1 && rm /tmp/pnpm.tgz \
  && ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm \
  && pnpm --version

# node fetches from root's mirror of the repo and from the Mac's clone (runner.mjs), neither its own: a local fetch
# passes no -c, so it's the system config.
RUN git config --system --add safe.directory /data/mirror.git \
  && git config --system --add safe.directory /host/alto.git
COPY known_hosts /app/known_hosts
COPY runner.mjs checks.mjs mirror-logs.mjs /app/
# What this runner was installed from: it says when main's differ (runner.mjs OWN).
COPY . /app/installed/

# The runner runs as root only to read /run/secrets (root's alone) and copy the build's output across; install and build
# run as uid 1001, sign and deploy as node (runner.mjs).
ENV PNPM_VERSION=$PNPM_VERSION DATA_DIR=/data LOG_DIR=/logs SECRETS_DIR=/run/secrets WRANGLER_SEND_METRICS=false
VOLUME /data
EXPOSE 8787
CMD ["node", "/app/runner.mjs"]
