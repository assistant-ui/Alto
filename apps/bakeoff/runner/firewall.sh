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

