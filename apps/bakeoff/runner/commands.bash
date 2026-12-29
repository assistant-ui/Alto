# Bakeoff's record of the agent's shell commands: BASH_ENV for Claude Code in a run's container (sandbox.sh puts this
# file at /etc/bakeoff/commands.bash, root's, and points Claude Code's BASH_ENV at it). Every bash that Claude Code
# starts reads it first; only a Bash tool call's own shell (its -c string ends in Claude Code's `pwd -P >| …-cwd`) is
# recorded, and only from the agent's command on (Claude Code's `eval '<command>'`), not Claude Code's
# set-up around it. What it writes goes to /trace/bakeoff/ (the run's trace, which the runner collects), never to the
# command's output, and the command runs as it would without it: same output, exit status and behaviour.
#
# How: a DEBUG trap, which bash runs before each simple command (and each for, case, [[ ]] and (( ))), inherited into
# subshells and command substitutions (set -T; not into functions, whose call is the command). For each one it
# appends a line to commands.jsonl:
#
#   {"k":<call>,"p":<pid>,"n":<seq>,"t":<epoch s>,"o":<output offset>,"r":"f"|"m"|"l","s":<$?>,"ps":[<PIPESTATUS>],"c":<text>}
#
# `s` and `ps` are the status as it stands when the command starts: what the command before it in its process ended
# with, so a command's own status is read off the next line of its process (@assistant-ui/trajectory's addBakeoffCommands does). `r` is
# its place in a pipeline (first, middle, last), from the pipes bash holds open while it starts one: a pipeline's
# statuses come together, in PIPESTATUS, once all of it is done. `o` is how far the call's output file (Claude Code's,
# stdout and stderr together) had grown, so each command's own output is the part between its offset and the next
# one's. A subshell's first line says whose it is ("f":<parent pid>, and "same":1 when it has its parent's stdin and
# stdout: a `( … )` of its own, not part of a pipeline or a $( )). The call's first line is {"k","p","call":<its eval>,
# "t"}, and its last {"k","p","end":1,"t","o","s","ps"}; then the output file itself is copied to out/<call>.txt.
#
# What it can't tell: the eval around the command replaces PIPESTATUS once it ends, so of the command's last pipeline
# only the last element's status is known (`npm test | tail`: tail's); a subshell in a pipeline or a $( ) ends
# without a line. What it leaves visible to a command that looks for it: the T in $-, the traps (`trap -p`) and its
# __bakeoff_ functions and variables. A command that turns on xtrace or verbose (set -x, set -v), which would print the
# trap's own commands, or sets a trap of its own, ends the record there.
case "${BASH_EXECUTION_STRING-}" in
*" && pwd -P >| /tmp/claude-"*"-cwd") ;;
*) return 0 ;;
esac
# First, the shell again with io.c's library loaded (sandbox.sh builds it), the same pid, string and $0: how each
# process it starts ends is recorded too. The library takes LD_PRELOAD out of what bash sees.
if [[ -r /usr/local/lib/bakeoff-io.so && $(< /proc/$BASHPID/maps) != *bakeoff-io.so* ]]; then
  LD_PRELOAD=/usr/local/lib/bakeoff-io.so builtin exec /bin/bash -c "$BASH_EXECUTION_STRING" "$0"
fi
builtin unset BASH_ENV
# stderr, when it is the same file as stdout (Claude Code's output file, one open of it for both), gets an open of its
# own, appending to the same file as before, so its offset says how far stderr's writes went, apart from stdout's. What
# lands in the file, and in what order, stays the same. (Here: a redirection made in the trap would end with it.)
if [[ -f /proc/$BASHPID/fd/1 && /proc/$BASHPID/fd/1 -ef /proc/$BASHPID/fd/2 ]]; then
  exec 2>>"/proc/$BASHPID/fd/2"
fi

__bakeoff_dir=/trace/bakeoff
__bakeoff_on=        # recording: from the agent's command on
__bakeoff_done=      # the call's record is closed
__bakeoff_pid=$BASHPID
__bakeoff_top=$BASHPID
__bakeoff_n=0
__bakeoff_base=
__bakeoff_k=
__bakeoff_ino=

# The text (its first $2 characters, 4000 unless given) as a JSON string's inside, in __bakeoff_j.
__bakeoff_json() {
  local s=${1:0:${2:-4000}}
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\t'/\\t}
  s=${s//$'\r'/\\r}
  s=${s//[[:cntrl:]]/ }
  __bakeoff_j=$s
  builtin return 0
}

# How far the call's output file has grown, in __bakeoff_o (empty when the shell's stdout and stderr are both elsewhere
# now), and by its stdout's writes and its stderr's (__bakeoff_o1, __bakeoff_o2: the offset after each one's last write,
# since each appends; commands.bash gives stderr an open of its own as the call starts).
__bakeoff_offset() {
  local fd k v pos ino
  __bakeoff_o= __bakeoff_o1= __bakeoff_o2=
  for fd in 1 2; do
    pos= ino=
    # Not under 2>/dev/null: that would be the fd 2 it reads.
    [[ -r /proc/$__bakeoff_top/fdinfo/$fd ]] || continue
    while IFS=$' \t' builtin read -r k v; do
      case $k in pos:) pos=$v ;; ino:) ino=$v ;; esac
    done </proc/$__bakeoff_top/fdinfo/$fd
    [[ -n $ino && $ino == "$__bakeoff_ino" && $pos =~ ^[0-9]+$ ]] || continue
    builtin printf -v "__bakeoff_o$fd" %s "$pos"
    [[ -z $__bakeoff_o || $pos -gt $__bakeoff_o ]] && __bakeoff_o=$pos
  done
  builtin return 0
}

# The offsets, as JSON fields.
__bakeoff_offsets() {
  __bakeoff_f=${__bakeoff_o:+,\"o\":$__bakeoff_o}${__bakeoff_o1:+,\"o1\":$__bakeoff_o1}${__bakeoff_o2:+,\"o2\":$__bakeoff_o2}
  builtin return 0
}

__bakeoff_write() {
  # stderr closed, not /dev/null: io.c would keep what went there as the command's.
  builtin printf '%s\n' "$1" 2>&- >>"$__bakeoff_dir/commands.jsonl"
  builtin return 0
}

# The status as it stands, as JSON fields.
__bakeoff_status() {
  local IFS=,
  __bakeoff_s="\"s\":$1,\"ps\":[${*:2}]"
  builtin return 0
}

# This process's last line: its status at its end.
__bakeoff_end() {
  __bakeoff_status "$@"
  __bakeoff_offset
  __bakeoff_offsets
  __bakeoff_write "{\"k\":\"$__bakeoff_k\",\"p\":$BASHPID,\"end\":1,\"t\":$EPOCHREALTIME$__bakeoff_f,$__bakeoff_s}"
  builtin return 0
}

# The call's end, in its own shell: its last line, and a copy of its output (stdout and stderr together, as Claude Code
# keeps them): its first 256 KB, up to its first byte that isn't UTF-8 (iconv without -c stops there), so every byte
# kept is at the offset the record says. The run's trace takes text alone.
__bakeoff_close() {
  [[ -n $__bakeoff_on && -z $__bakeoff_done ]] || builtin return 0
  __bakeoff_done=1
  __bakeoff_end "$@"
  [[ -e /dev/null/bakeoff/end ]]
  builtin trap - DEBUG
  if [[ -n $__bakeoff_o && $__bakeoff_o -gt 0 && -f /proc/$__bakeoff_top/fd/1 ]]; then
    { /usr/bin/head -c 262144 "/proc/$__bakeoff_top/fd/1" | /usr/bin/iconv -f UTF-8 -t UTF-8 >"$__bakeoff_dir/out/$__bakeoff_k.txt"; } 2>/dev/null
  fi
  builtin return 0
}

# The call's shell exiting before Claude Code's `pwd -P` (the agent's command failed, or exited). (bash runs the DEBUG
# trap before an EXIT trap too, with the -c string's last command as BASH_COMMAND, Claude Code's `pwd -P`: that closes
# the record first, with the same status.)
__bakeoff_exit() {
  local s=$? ps=("${PIPESTATUS[@]}")
  __bakeoff_close "$s" "${ps[@]}"
  builtin return 0
}

# Where the command is in a pipeline bash is starting, from the pipes it holds open between fds 3 and 9 (leaving out
# those it held when the call began, Claude Code's own), in __bakeoff_r: f before its first command (the next pipe,
# both ends), m before a middle one (the last pipe's read end and the next pipe), l before its last (the last pipe's
# read end alone), empty outside one. With job control on (set -m, as in Claude Code's shell), bash also holds a pipe
# of its own, both ends, from the pipeline's first fork to its last.
__bakeoff_role() {
  local i j fds=() lone=0 pairs=0 paired
  __bakeoff_r=
  for i in 3 4 5 6 7 8 9; do
    [[ -p /proc/$BASHPID/fd/$i && " $__bakeoff_base " != *" $i "* ]] && fds+=("$i")
  done
  ((${#fds[@]})) || builtin return 0
  for i in "${fds[@]}"; do
    paired=
    for j in "${fds[@]}"; do
      [[ $i != "$j" && /proc/$BASHPID/fd/$i -ef /proc/$BASHPID/fd/$j ]] && paired=1
    done
    if [[ -n $paired ]]; then pairs=$((pairs + 1)); else lone=$((lone + 1)); fi
  done
  pairs=$((pairs / 2))
  if ((lone == 0)); then
    ((pairs >= 1)) && __bakeoff_r=f
  elif ((lone == 1)); then
    [[ $- == *m* ]] && pairs=$((pairs - 1))
    if ((pairs >= 1)); then __bakeoff_r=m; else __bakeoff_r=l; fi
  fi
  builtin return 0
}

__bakeoff_debug() {
  local s=$1 c=$2 r= extra=
  builtin shift 2
  # Not inside a function (functrace runs the trap there too): ours, and the shell functions Claude Code defines
  # (grep, find); the agent's command is its call to one, and a sourced file the call of source.
  [[ -z ${FUNCNAME[1]-} ]] || builtin return 0
  if [[ -z $__bakeoff_on ]]; then
    # Claude Code's own commands until the agent's: `eval '<command>' < /dev/null` (without the < /dev/null when the
    # command holds a heredoc; Claude Code's other evals are `'eval' …`).
    [[ $BASHPID == "$__bakeoff_top" && $c == "eval "* ]] || builtin return 0
    __bakeoff_on=1
    __bakeoff_k=$BASHPID-${EPOCHREALTIME/./}
    # Set here, after Claude Code's snapshot of the shell's options, which may turn it off again.
    builtin set -T
    # The pipes the shell holds already (Claude Code's own), which aren't a pipeline's.
    local i
    for i in 3 4 5 6 7 8 9; do
      [[ -p /proc/$BASHPID/fd/$i ]] && __bakeoff_base+=" $i"
    done
    local k v
    while IFS=$' \t' builtin read -r k v; do
      [[ $k == ino: ]] && __bakeoff_ino=$v
    done 2>/dev/null </proc/$BASHPID/fdinfo/1
    __bakeoff_json "$c" 65536
    __bakeoff_write "{\"k\":\"$__bakeoff_k\",\"p\":$BASHPID,\"call\":\"$__bakeoff_j\",\"t\":$EPOCHREALTIME}"
    builtin return 0
  fi
  [[ -z $__bakeoff_done ]] || builtin return 0
  if [[ $BASHPID == "$__bakeoff_top" && $c == "pwd -P >| /tmp/claude-"*"-cwd" ]]; then
    __bakeoff_close "$s" "$@"
    builtin return 0
  fi
  # A command that would make bash print the trap's own commands, or that sets a trap: the record ends before it.
  if [[ $c =~ ^(builtin[[:space:]]+)?(set[[:space:]].*(-[[:alnum:]]*[xv]|xtrace|verbose)|trap([[:space:]]|$)) ]]; then
    if [[ $BASHPID == "$__bakeoff_top" ]]; then
      __bakeoff_close "$s" "$@"
      builtin trap - EXIT
    else
      __bakeoff_done=1
      builtin trap - DEBUG
    fi
    builtin return 0
  fi
  if [[ $BASHPID != "$__bakeoff_pid" ]]; then
    # A subshell's first command: say whose it is, and whether it has its parent's stdin and stdout.
    extra=",\"f\":$__bakeoff_pid"
    [[ /proc/$BASHPID/fd/0 -ef /proc/$__bakeoff_pid/fd/0 && /proc/$BASHPID/fd/1 -ef /proc/$__bakeoff_pid/fd/1 ]] && extra+=",\"same\":1"
    __bakeoff_pid=$BASHPID
  fi
  (( __bakeoff_n++ < 5000 )) || builtin return 0
  __bakeoff_role
  r=$__bakeoff_r
  __bakeoff_status "$s" "$@"
  __bakeoff_offset
  __bakeoff_offsets
  __bakeoff_json "$c"
  __bakeoff_write "{\"k\":\"$__bakeoff_k\",\"p\":$BASHPID,\"n\":$__bakeoff_n,\"t\":$EPOCHREALTIME$__bakeoff_f${r:+,\"r\":\"$r\"}$extra,$__bakeoff_s,\"c\":\"$__bakeoff_j\"}"
  # The command, to io.c's library (a stat it answers itself), before bash starts any process for it.
  [[ -e /dev/null/bakeoff/$__bakeoff_k/$BASHPID/$__bakeoff_n ]]
  builtin return 0
}

builtin trap '__bakeoff_debug "$?" "$BASH_COMMAND" "${PIPESTATUS[@]}"' DEBUG
builtin trap '__bakeoff_exit' EXIT
