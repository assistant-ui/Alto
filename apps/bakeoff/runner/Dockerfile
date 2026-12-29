# The sandbox every Bakeoff run happens in (runner.ts builds it as bakeoff-agent:<this file's hash>): Debian with
# Node, git, iptables (the run's firewall, firewall.sh), Claude Code, Antigravity's CLI, Craft Anything's CLI with the
# Chromium it studies websites in (a craft run, craft.sh), and a web bundle packer. The agent runs as `node`
# (uid 1000) with no capabilities; it sees only its run's folder, mounted at /work (and a convert run Alto's kit,
# read-only at /alto), and the internet.
#
# Its cloud stage is Alto Cloud's runner (cloud.ts): the same sandbox with the runner in it, which a container host
# runs as one long-lived container (README, "Alto Cloud's runner"). The runner on a Mac builds only the sandbox.
FROM node:24-bookworm AS sandbox
RUN apt-get update \
  && apt-get install -y --no-install-recommends iptables chromium fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*
# Chromium's own sandbox needs user namespaces, which the container's seccomp profile doesn't allow, so it runs without
# it: the container is its sandbox (no capabilities, the run's firewall, only the run's folder). Debian's chromium
# reads its flags from /etc/chromium.d.
RUN echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox"' > /etc/chromium.d/bakeoff-no-sandbox
# A craft run's settings for Claude Code (craft.ts, proxyEnv) and the key proxy's request checks (keyproxy.ts) were
# measured on this version: check both again when it changes.
RUN npm install -g @anthropic-ai/claude-code@2.1.337 && npm cache clean --force
# Antigravity's CLI (agy), its Linux build of one version, checked against the sha512 its release manifest gives
# (antigravity.google/cli/install.sh reads the same manifests). No sign-in in the image: a run of it gets one read-only
# (sandbox.sh).
RUN set -eu; \
  case "$(dpkg --print-architecture)" in \
    arm64) url=linux-arm/cli_linux_arm64.tar.gz; sum=dc0b974affde9623b159eec34d72fd48f0d220538a7fa60c68ff78615e65b732a3e02069f0c46c3c7d25493a19f9a6da6fe60dd71d35dc3eb1dc5718b747d446 ;; \
    amd64) url=linux-x64/cli_linux_x64.tar.gz; sum=b14aeb6be86ba4111ed327e18c6b7b624bb17d34dbf9d72b9e3abb77af7caf1108a45fe6f480764f1e95adeb684bc4112642bc0ce4d5a7637a6eef74edf85e0a ;; \
  esac; \
  curl -fsSL -o /tmp/agy.tar.gz "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.25-4542227695927296/$url"; \
  echo "$sum  /tmp/agy.tar.gz" | sha512sum -c -; \
  tar -xzf /tmp/agy.tar.gz -C /tmp antigravity; \
  install -m 755 /tmp/antigravity /usr/local/bin/agy; \
  rm -f /tmp/agy.tar.gz /tmp/antigravity
# Craft Anything's CLI (github.com/storytold/craft-anything), its Linux build of one release, checked against the
# sha256 GitHub gives for that release's asset. It finds Chromium on the PATH.
RUN set -eu; \
  case "$(dpkg --print-architecture)" in \
    arm64) arch=aarch64; sum=b4255ac806e2a598b9fc6dba4e8ed2190e49baafd2f68dd7e037f3294e472941 ;; \
    amd64) arch=x86_64; sum=83ec0730c9117f399122b315c63ed4c3a8d31ac55bddd74cb8b33cd2f76ef704 ;; \
  esac; \
  curl -fsSL -o /tmp/craft.tar.gz "https://github.com/storytold/craft-anything/releases/download/v0.6.1/craft-anything-0.6.1-linux-$arch.tar.gz"; \
  echo "$sum  /tmp/craft.tar.gz" | sha256sum -c -; \
  tar -xzf /tmp/craft.tar.gz -C /tmp "craft-anything-0.6.1-linux-$arch/bin/craft-anything-cli"; \
  install -m 755 "/tmp/craft-anything-0.6.1-linux-$arch/bin/craft-anything-cli" /usr/local/bin/craft-anything-cli; \
  rm -rf /tmp/craft.tar.gz "/tmp/craft-anything-0.6.1-linux-$arch"
# The packer Alto's CLI uses (packages/app-bundle/src/pack.ts in its kit, which a convert run mounts at /alto; kit.ts links the
# kit's node_modules here).
RUN npm install -g wbn@0.0.10 && npm cache clean --force
# pnpm, for a base whose setup or an agent that uses it: on the PATH of everyone in the container (installed with npm,
# not corepack, whose shim would fetch pnpm again for the run user, at run time).
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
# The agent's commits, unless it names itself; the runner's own commit names "Bakeoff runner" (collect.mjs).
RUN git config --system user.name "Bakeoff agent" \
  && git config --system user.email "agent@bakeoff.invalid" \
  && git config --system init.defaultBranch main \
  && git config --system safe.directory '*'
# Chromium renders whatever page a craft run studies, without its own sandbox (above): it starts with none of the
# builder's credentials in its environment. They stay readable to a process of the same user, so this narrows the reach
# of a compromised renderer rather than closing it; Chromium's own sandbox would.
RUN echo 'unset CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL' > /etc/chromium.d/bakeoff-no-secrets
WORKDIR /work

# Alto Cloud's runner, built from this folder after the runner's own build (vite.config.ts). Its firewall is set once,
# as it starts, for the whole container; then the runner runs as root, keeping its Alto sign-in in /data (a volume
# only root can read), and each run's Craft Anything, one at a time, as the run user bakeoff in a folder under
# /var/lib/bakeoff. bakeoff's uid here, 1999, is a placeholder below the uids the runner takes: firewall.sh gives it
# the container's own, BAKEOFF_RUN_UID, and a runner started without firewall.sh finds it unchanged and won't start.
FROM sandbox AS cloud
COPY dist/bakeoff-runner.mjs firewall.sh /opt/bakeoff/
# The run shares /dev/shm with the runner, and its pages count against the container's memory (README keeps it small):
# Chromium keeps its shared memory in the run's own temporary folder instead.
RUN echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --disable-dev-shm-usage"' > /etc/chromium.d/bakeoff-no-dev-shm
ENV XDG_CONFIG_HOME=/data/config BAKEOFF_HOME=/var/lib/bakeoff
# tini is the container's first process: it reaps what a run leaves behind when its processes are killed, which
# the runner (a child of it) can't, so they don't pile up as zombies. /run/lock is on the container's writable layer,
# the host's disk, so the run can't write there: the folders it shares with the runner are tmpfs the README caps, and
# its own folder is on the volume at /var/lib/bakeoff, under the runner's disk floor.
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/* \
  && mkdir -m 700 /data && mkdir -p /var/lib/bakeoff && chmod 755 /run/lock \
  && useradd --no-create-home --shell /usr/sbin/nologin --uid 1999 bakeoff
VOLUME /data
ENTRYPOINT ["/usr/bin/tini", "--", "/bin/bash", "-c", "bash /opt/bakeoff/firewall.sh && exec node /opt/bakeoff/bakeoff-runner.mjs \"$@\"", "bakeoff-runner"]
