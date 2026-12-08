# syntax=docker/dockerfile:1
# The root file system of the terminal's distro image (build.ts): Alpine's aarch64 minirootfs with git and Node.js
# installed at build time (the guest has no network), unkernel's Alpine files (guest/distro/alpine/rootfs, license
# headers stripped by its own install_tree) and the account "user" with doas, as unkernel's own Alpine image has them.
# Needs the named build context `unkernel`: a checkout at the commit the app's unkernel was built from.

FROM alpine:3.24 AS kwfiles
RUN apk add --no-cache bash findutils
COPY --from=unkernel guest/lib/stage.sh /stage.sh
COPY --from=unkernel guest/distro/alpine/rootfs /src
RUN bash -c '. /stage.sh && install_tree /src /out'

FROM scratch AS root
# The minirootfs unkernel's Alpine image pins (guest/distro/alpine/pins.sh); build.ts checks its SHA-256.
ADD alpine-minirootfs.tar.gz /
ARG PACKAGES
# The name the guest keeps this image's root changes under on the data disk (/data/distros/<name>/).
ARG DISTRO
# Like unkernel's image, community stays out of the active repositories (/etc/kw-apk-lazy, which /etc/kw-apk-enable
# adds back): every apk command parses every index.
RUN apk add --no-cache $PACKAGES doas doas-sudo-shim \
 && r=/etc/apk/repositories \
 && grep '/community$' $r > /etc/kw-apk-lazy \
 && grep -v '/community$' $r > $r.kw && cat $r.kw > $r && rm $r.kw \
 && adduser -D -u 1000 -s /bin/sh user \
 && for g in wheel audio video input users; do addgroup user $g; done \
 && echo hvc0 >> /etc/securetty \
 && echo "$DISTRO" > /usr/lib/kw-distro \
 && rm -rf /var/cache/apk/* /root/.ash_history
COPY --from=kwfiles /out/ /
RUN chmod 400 /etc/doas.d/kw-user.conf
