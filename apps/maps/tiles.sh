#!/usr/bin/env bash
# Maps's tiles: Protomaps' daily build of OpenStreetMap (https://docs.protomaps.com/basemaps/downloads), one PMTiles file.
#   apps/maps/tiles.sh dev    San Francisco and Marin cut from the latest build, apps/maps/tiles/dev.pmtiles (18 MB), which the dev server serves
#   apps/maps/tiles.sh host   the latest build on R2 at https://tiles.alto-os.com/planet.pmtiles, which production reads (src/sources.ts)
# Each step looks before it acts, so running either again does only what's left.
set -euo pipefail
cd "$(dirname "$0")"

BUILDS=https://build.protomaps.com
BUCKET=alto-maps-tiles
DOMAIN=tiles.alto-os.com

need() { command -v "$1" >/dev/null || { echo "$1 is missing: brew install $1" >&2; exit 1; }; }

# Builds are named by their day; today's may not be out yet.
latest() {
  for days in 0 1 2 3 4 5 6 7; do
    day=$(date -u -v-"$days"d +%Y%m%d 2>/dev/null || date -u -d "-$days day" +%Y%m%d)
    if curl -sfI "$BUILDS/$day.pmtiles" >/dev/null; then echo "$BUILDS/$day.pmtiles"; return; fi
  done
  echo "No build in the last week at $BUILDS" >&2
  exit 1
}

dev() {
  need pmtiles
  if [ -s tiles/dev.pmtiles ]; then echo "tiles/dev.pmtiles is there (delete it for a newer one)"; return; fi
  mkdir -p tiles
  pmtiles extract "$(latest)" tiles/dev.pmtiles --bbox=-122.65,37.70,-122.35,37.95
}

# Needs `wrangler login`, and an R2 API token with Object Read & Write on the bucket (dashboard: R2, Manage API tokens).
# The planet is about 140 GB, so rclone streams it from the build to R2 without keeping it here.
host() {
  need rclone
  : "${R2_ACCESS_KEY_ID:?an R2 API token: its access key id}" "${R2_SECRET_ACCESS_KEY:?an R2 API token: its secret access key}"
  : "${ZONE_ID:?the zone id of alto-os.com (dashboard: alto-os.com, Overview)}"
  export CLOUDFLARE_ACCOUNT_ID=${CLOUDFLARE_ACCOUNT_ID:-5c52327048f352f85fb041947c406ab4}
  wrangler() { pnpm exec wrangler "$@"; }

  wrangler r2 bucket info "$BUCKET" >/dev/null 2>&1 || wrangler r2 bucket create "$BUCKET"
  # Any page may read the tiles, a range at a time; PMTiles checks the ETag to notice a newer file.
  cors=$(mktemp)
  echo '{"rules":[{"allowed":{"origins":["*"],"methods":["GET","HEAD"],"headers":["range","if-match"]},"exposeHeaders":["etag","content-range","content-length"],"maxAgeSeconds":86400}]}' >"$cors"
  wrangler r2 bucket cors set "$BUCKET" --file "$cors" --force
  rm "$cors"
  wrangler r2 bucket domain list "$BUCKET" | grep -q "$DOMAIN" || wrangler r2 bucket domain add "$BUCKET" --domain "$DOMAIN" --zone-id "$ZONE_ID" --min-tls 1.2 --force

  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY RCLONE_CONFIG_R2_ENDPOINT=https://$CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com
  build=$(latest)
  # Each day's build has its own size, so the same size there means it's this build.
  size=$(curl -sfI "$build" | awk 'tolower($1) == "content-length:" { print $2 + 0 }')
  there=$(rclone size --json "R2:$BUCKET/planet.pmtiles" 2>/dev/null | sed -E 's/.*"bytes":([0-9]+).*/\1/' || true)
  if [ "$there" = "$size" ]; then echo "https://$DOMAIN/planet.pmtiles is $build already"; return; fi
  rclone copyurl "$build" "R2:$BUCKET/planet.pmtiles" --s3-chunk-size 256M --s3-upload-concurrency 8 --header-upload "Cache-Control: public, max-age=86400" --progress
  echo "https://$DOMAIN/planet.pmtiles is $build"
}

case "${1:-}" in
  dev) dev ;;
  host) host ;;
  *) echo "usage: apps/maps/tiles.sh dev|host" >&2; exit 1 ;;
esac
