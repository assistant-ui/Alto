#!/bin/bash
# A run's firewall, first in its container's shell (runner.ts runs it before sandbox.sh or craft.sh, as root with
# NET_ADMIN): the container reaches the internet and its DNS server, and nothing on this machine, its LAN, its tailnet
# or the container network (OrbStack forwards host.docker.internal to the Mac's loopback services), but for a craft
# run the runner's key proxy (keyproxy.ts), at its port ($BAKEOFF_PROXY_PORT) on host.docker.internal alone. Its own
# loopback stays open: a craft run's preview of the site it built is served there.
set -euo pipefail

iptables -A OUTPUT -o lo -j ACCEPT
dns=$(awk '/^nameserver/ { print $2; exit }' /etc/resolv.conf)
iptables -A OUTPUT -d "$dns" -p udp --dport 53 -j ACCEPT
iptables -A OUTPUT -d "$dns" -p tcp --dport 53 -j ACCEPT
if [ -n "${BAKEOFF_PROXY_PORT:-}" ]; then
  hdi=$(getent ahostsv4 host.docker.internal | awk 'NR==1 { print $1 }')
  [ -n "$hdi" ]
  iptables -A OUTPUT -d "$hdi" -p tcp --dport "$BAKEOFF_PROXY_PORT" -j ACCEPT
fi
for net in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/3; do
  iptables -A OUTPUT -d "$net" -j REJECT
done
# No IPv6 at all: the container's v6 network reaches the host too.
ip6tables -P OUTPUT DROP
ip6tables -A OUTPUT -o lo -j ACCEPT
# No mail from here.
iptables -A OUTPUT -p tcp -m multiport --dports 25,465,587 -j REJECT
# appOS Cloud: its run (the image's user bakeoff) opens at most 25 new connections a second, after a burst of 250, on
# any interface: a closed one keeps its entry in the host's connection-tracking table for up to 2 minutes, and other
# containers need room in it too. A kernel without the owner, conntrack or limit matches stops the container here.
# First the run user takes this container's own uid (BAKEOFF_RUN_UID, README; the runner won't start without it), since
# the kernel counts a uid's processes and other limits across the host, not per container.
if id bakeoff >/dev/null 2>&1; then
  [ -z "${BAKEOFF_RUN_UID:-}" ] || usermod -u "$BAKEOFF_RUN_UID" bakeoff
  for t in iptables ip6tables; do
    $t -N RUNNEW
    $t -A RUNNEW -m limit --limit 25/second --limit-burst 250 -j RETURN
    $t -A RUNNEW -j REJECT
    $t -I OUTPUT 1 -m owner --uid-owner bakeoff -m conntrack --ctstate NEW -j RUNNEW
  done
fi
