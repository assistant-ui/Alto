// Bakeoff's record of how each process a Bash call's shell starts ends: a library the call's shell loads (LD_PRELOAD,
// which commands.bash sets as it starts the shell again; its subshells, forks of it, have it too). It wraps the
// shell's fork and waitpid, which do and answer exactly what they would without it, and writes to
// /trace/bakeoff/io.jsonl a line for each:
//
//   {"k":<call>,"sp":<pid>,"n":<seq>,"p":<pid>,"fork":<pid>}   the shell (p) started a process for the command it is at
//   {"k":<call>,"p":<pid>,"wait":<pid>,"x":<status>}           a process it started ended: its exit status, or 128 +
//                                                               the signal that killed it
//
// k, sp and n name the command (commands.jsonl's call, the pid of the shell that recorded it, and its seq there):
// commands.bash tells this library before each command by asking bash whether /dev/null/bakeoff/<k>/<sp>/<n> exists
// (bash's stat, which this wraps and answers as stat would: no). That gives each command its own status where bash's
// PIPESTATUS can't, the elements of a call's last pipeline (`git log | head`). The library takes LD_PRELOAD out of the
// shell's environment as it starts, so nothing the shell runs loads it or sees it.
//
// It also keeps what a command sends to /dev/null. bash opens a redirection's file itself (`2>/dev/null`, `>/dev/null`),
// for a builtin in the shell and for a program in the process it starts before the program runs. When it opens
// exactly /dev/null to write, this gives it a pipe instead, whose other end a process of its own reads to its end:
// it keeps the first CAP bytes in /trace/bakeoff/null/<id>.txt (whole UTF-8 characters, up to the first byte that
// isn't UTF-8; <id>.cut when it cut any) and drops the rest, so a write never waits or fails, as
// /dev/null's never do. Where that can't be set up, the open is /dev/null's. A read of /dev/null, or any other path,
// is never touched. It writes
//
//   {"k","sp","n","p","null":<id>}   the command's open of /dev/null that <id> keeps
//   {"k","p","null":<id>,"fd":<fd>}  bash made it the command's fd (1 stdout, 2 stderr)
//
// And where else a command writes through a redirection (`> files.txt`, `>> .gitignore`, `2> errs.txt`): for each open
// bash makes to write any other path (outside the run's record), the path as written and where it is, whether it
// appends, and the file's size after the open; when O_TRUNC replaces an existing regular UTF-8 file (up to CAP bytes),
// its contents beforehand are kept in /trace/bakeoff/before/<id>.txt ("before":1) so viewers can show a diff; then, as
// each later command starts and as the call ends, how big each such file of the call has grown (stat):
//
//   {"k","sp","n","p","redirect":<id>,"abs":<path>,"append":0|1,"after":<size>,"before":1?}
//   {"k","p","redirect":<id>,"fd":<fd>}                 bash made it the command's fd
//   {"k","p","redirect":<id>,"size":<size>}             its size now (when it changed, as this process last saw it)
//
// What a program can tell: its stdout or stderr is a pipe, not the character device /dev/null is (a check few make:
// GNU tar skips reading what it would write to /dev/null, and reads it instead).
#define _GNU_SOURCE
#include <dlfcn.h>
#include <signal.h>
#include <stdarg.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#define LOG "/trace/bakeoff/io.jsonl"
#define SIGNAL "/dev/null/bakeoff/"
#define LOG_FD 977

static char cmd[160];  // "k":"…","sp":…,"n":…  of the command the shell is at; empty: none
static char call[80];  // "k":"…" of the call
static void grown(void);
#define CAP (64 * 1024)
/** The fds of this process that are a /dev/null keeper's pipe, by fd: its id ("<pid>-<n>"), or empty. */
static char sinks[1024][24];

static void emit(const char *line, int len) {
  static pid_t opened;
  static int fd = -1;
  if (len <= 0) return;
  if (fd < 0 || opened != getpid()) {
    int f = open(LOG, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0644);
    if (f < 0) return;
    // Far from the low fds bash uses (a pipeline's pipes, the fds it saves while it redirects).
    fd = fcntl(f, F_DUPFD_CLOEXEC, LOG_FD);
    close(f);
    opened = getpid();
  }
  if (fd >= 0) (void)!write(fd, line, (size_t)len);
}

/** /dev/null/bakeoff/<k>/<sp>/<n>: the command the shell is at now; /dev/null/bakeoff/end: none. */
static int told(const char *path) {
  if (strncmp(path, SIGNAL, strlen(SIGNAL)) != 0) return 0;
  const char *k = path + strlen(SIGNAL);
  const char *a = strchr(k, '/'), *b = a ? strchr(a + 1, '/') : NULL;
  if (!a || !b || a - k > 60) cmd[0] = 0;
  else {
    snprintf(cmd, sizeof cmd, "\"k\":\"%.*s\",\"sp\":%ld,\"n\":%ld", (int)(a - k), k, strtol(a + 1, NULL, 10), strtol(b + 1, NULL, 10));
    snprintf(call, sizeof call, "\"k\":\"%.*s\"", (int)(a - k), k);
  }
  return 1;
}

int stat(const char *restrict path, struct stat *restrict buf) {
  static int (*real)(const char *restrict, struct stat *restrict);
  if (!real) real = dlsym(RTLD_NEXT, "stat");
  if (path && told(path)) {
    grown();
    // Answered as stat answers for a path under /dev/null, errno and all: the shell sees what it would without this.
    errno = ENOTDIR;
    return -1;
  }
  return real(path, buf);
}

pid_t fork(void) {
  static pid_t (*real)(void);
  if (!real) real = dlsym(RTLD_NEXT, "fork");
  pid_t pid = real();
  int saved = errno;
  if (pid > 0 && cmd[0]) {
    char line[256];
    emit(line, snprintf(line, sizeof line, "{%s,\"p\":%d,\"fork\":%d}\n", cmd, (int)getpid(), (int)pid));
  }
  errno = saved;
  return pid;
}

pid_t waitpid(pid_t pid, int *status, int options) {
  static pid_t (*real)(pid_t, int *, int);
  if (!real) real = dlsym(RTLD_NEXT, "waitpid");
  int own, *s = status ? status : &own;
  pid_t r = real(pid, s, options);
  int saved = errno;
  if (r > 0 && call[0] && (WIFEXITED(*s) || WIFSIGNALED(*s))) {
    char line[160];
    emit(line, snprintf(line, sizeof line, "{%s,\"p\":%d,\"wait\":%d,\"x\":%d}\n", call, (int)getpid(), (int)r, WIFEXITED(*s) ? WEXITSTATUS(*s) : 128 + WTERMSIG(*s)));
  }
  errno = saved;
  return r;
}

static int (*real_open)(const char *, int, ...);
static int (*real_dup2)(int, int);
static int (*real_close)(int);
static int (*real_fcntl)(int, int, ...);

/**
 * How many bytes at the start of buf[0..n) are whole UTF-8 characters, as a strict decoder takes them (no overlong
 * form, no surrogate, nothing past U+10FFFF); *bad when it stopped at a byte that can't start or go on one (rather than
 * at a character the end cut off).
 */
static size_t whole(const unsigned char *b, size_t n, int *bad) {
  size_t i = 0;
  *bad = 0;
  while (i < n) {
    unsigned c = b[i];
    size_t len = c < 0x80 ? 1 : c >= 0xC2 && c <= 0xDF ? 2 : c >= 0xE0 && c <= 0xEF ? 3 : c >= 0xF0 && c <= 0xF4 ? 4 : 0;
    if (!len) return *bad = 1, i;
    unsigned lo = c == 0xE0 ? 0xA0 : c == 0xF0 ? 0x90 : 0x80;
    unsigned hi = c == 0xED ? 0x9F : c == 0xF4 ? 0x8F : 0xBF;
    for (size_t j = 1; j < len; j++) {
      if (i + j >= n) return i;
      unsigned d = b[i + j];
      if (d < (j == 1 ? lo : 0x80) || d > (j == 1 ? hi : 0xBF)) return *bad = 1, i;
    }
    i += len;
  }
  return i;
}

/**
 * The process that reads a keeper pipe's end `in` to its end, keeping in `out` the first CAP bytes of whole UTF-8
 * characters, up to the first byte that isn't UTF-8 (the run's record takes text alone), and dropping the rest. When
 * it cut anything, `cut` (the same name, .cut) says so.
 */
static void keep(int in, int out, const char *cut) {
  unsigned char held[CAP + 65536];
  size_t have = 0, kept = 0;
  int done = 0, bad = 0;
  for (;;) {
    unsigned char buf[65536];
    ssize_t n = read(in, buf, sizeof buf);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    if (done) continue;
    memcpy(held + have, buf, (size_t)n);
    have += (size_t)n;
    size_t ok = whole(held, have, &bad);
    if (kept + ok > CAP) ok = whole(held, CAP - kept, &bad), done = 1;
    if (bad) done = 1;
    if (ok && write(out, held, ok) > 0) kept += ok;
    memmove(held, held + ok, have - ok);
    have -= ok;
  }
  // A character the end cut off is a cut too.
  if (done || have) {
    int f = open(cut, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (f >= 0) (void)!write(f, "cut\n", 4), close(f);
  }
}

/** A pipe for an open of /dev/null to write: its write end, flags as asked; -1 where it can't be (open /dev/null then). */
static int keeper(int flags) {
  static int count;
  if (!cmd[0]) return -1;
  char id[24], path[96];
  snprintf(id, sizeof id, "%d-%d", (int)getpid(), ++count);
  snprintf(path, sizeof path, "/trace/bakeoff/null/%s.txt", id);
  int out = real_open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
  if (out < 0) return -1;
  int fds[2];
  if (pipe2(fds, O_CLOEXEC) < 0) {
    real_close(out);
    return -1;
  }
  static pid_t (*real_fork)(void);
  if (!real_fork) real_fork = dlsym(RTLD_NEXT, "fork");
  // Two forks: the reader is no child of the shell's (bash never sees it end), and the first one ends at once.
  pid_t first = real_fork();
  if (first < 0) {
    real_close(fds[0]), real_close(fds[1]), real_close(out);
    return -1;
  }
  if (first == 0) {
    if (real_fork() == 0) {
      // Only the pipe's read end and the file stay open: another pipe held here would never see its end.
      signal(SIGPIPE, SIG_IGN);
      signal(SIGINT, SIG_IGN);
      dup2(fds[0], 0);
      dup2(out, 1);
      close_range(2, ~0U, 0);
      char cut[100];
      snprintf(cut, sizeof cut, "%.*s.cut", (int)(strlen(path) - 4), path);
      keep(0, 1, cut);
    }
    _exit(0);
  }
  static pid_t (*real_waitpid)(pid_t, int *, int);
  if (!real_waitpid) real_waitpid = dlsym(RTLD_NEXT, "waitpid");
  while (real_waitpid(first, NULL, 0) < 0 && errno == EINTR) {
  }
  real_close(fds[0]);
  real_close(out);
  int w = fds[1];
  if (!(flags & O_CLOEXEC)) real_fcntl(w, F_SETFD, 0);
  if (w < 1024) snprintf(sinks[w], sizeof sinks[w], "%s", id);
  char line[256];
  emit(line, snprintf(line, sizeof line, "{%s,\"p\":%d,\"null\":\"%s\"}\n", cmd, (int)getpid(), id));
  return w;
}

/** `text` as a JSON string's inside, in out (cut to fit). */
static void json(char *out, size_t size, const char *text) {
  size_t at = 0;
  for (const unsigned char *c = (const unsigned char *)text; *c && at + 7 < size; c++) {
    if (*c == '"' || *c == '\\') out[at++] = '\\', out[at++] = (char)*c;
    else if (*c < 0x20) at += (size_t)snprintf(out + at, size - at, "\\u%04x", *c);
    else out[at++] = (char)*c;
  }
  out[at] = 0;
}

/**
 * The call's redirected files, which its shells measure (grown): /tmp/bakeoff-redirects-<call>.tsv, a line each: its
 * id, its inode (so a new file at the path isn't taken for it) and where it is. Out of the run's record: the measures
 * are what the record keeps.
 */
static int list_of(char *path, size_t size) {
  const char *q = strchr(call, ':');
  if (!q || q[1] != '"') return 0;
  snprintf(path, size, "/tmp/bakeoff-redirects-%.*s.tsv", (int)strcspn(q + 2, "\"/"), q + 2);
  return 1;
}

static int redirect_count;

/**
 * Before O_TRUNC replaces a regular UTF-8 file (up to CAP bytes), copy it to /trace/bakeoff/before/<id>.txt so a
 * viewer can diff what the redirection changed. Returns 1 when snapshotted (sets `id`), 2 when the path was
 * confirmed absent (ENOENT) or an empty regular file (before is ""), or 0 when unknown/skipped.
 */
static int snapshot_before(const char *path, char *id, size_t id_size) {
  // Only a regular file is opened to read: opening a FIFO to read waits for a writer (bash itself, stuck here), and
  // opening a device can act on it. O_NONBLOCK covers what the path became in between.
  struct stat st;
  if (fstatat(AT_FDCWD, path, &st, 0) != 0) return errno == ENOENT ? 2 : 0;
  if (!S_ISREG(st.st_mode) || st.st_size > CAP) return 0;
  if (st.st_size == 0) return 2;
  int src = real_open(path, O_RDONLY | O_NONBLOCK | O_NOCTTY | O_CLOEXEC);
  if (src < 0) return 0;
  if (fstat(src, &st) != 0 || !S_ISREG(st.st_mode) || st.st_size > CAP) {
    real_close(src);
    return 0;
  }
  if (st.st_size == 0) {
    real_close(src);
    return 2;
  }
  size_t len = (size_t)st.st_size;
  unsigned char *buf = malloc(len);
  if (!buf) {
    real_close(src);
    return 0;
  }
  size_t got = 0;
  while (got < len) {
    ssize_t n = read(src, buf + got, len - got);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    got += (size_t)n;
  }
  real_close(src);
  int bad = 0;
  if (got != len || memchr(buf, 0, got) != NULL || whole(buf, got, &bad) != got || bad) {
    free(buf);
    return 0;
  }
  snprintf(id, id_size, "r%d-%d", (int)getpid(), ++redirect_count);
  char dest[96];
  snprintf(dest, sizeof dest, "/trace/bakeoff/before/%s.txt", id);
  int out = real_open(dest, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
  if (out < 0) {
    free(buf);
    id[0] = 0;
    return 0;
  }
  size_t put = 0;
  while (put < got) {
    ssize_t n = write(out, buf + put, got - put);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    put += (size_t)n;
  }
  real_close(out);
  free(buf);
  if (put != got) {
    unlink(dest);
    id[0] = 0;
    return 0;
  }
  return 1;
}

/** bash opened `path` to write, for the command it is at: say so, and list it to measure later (grown). */
static void redirected(int fd, const char *path, int flags, int before_kind, const char *before_id) {
  struct stat st;
  if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) return;
  char id[24], abs[1024], cwd[768], a[2100], line[4096], list[160];
  if (before_id) snprintf(id, sizeof id, "%s", before_id);
  else snprintf(id, sizeof id, "r%d-%d", (int)getpid(), ++redirect_count);
  if (path[0] == '/') snprintf(abs, sizeof abs, "%s", path);
  else snprintf(abs, sizeof abs, "%s/%s", getcwd(cwd, sizeof cwd) ? cwd : ".", path);
  json(a, sizeof a, abs);
  const char *before_field = before_kind == 1 ? ",\"before\":1" : before_kind == 2 ? ",\"before\":0" : "";
  emit(
    line,
    snprintf(
      line,
      sizeof line,
      "{%s,\"p\":%d,\"redirect\":\"%s\",\"abs\":\"%s\",\"append\":%d,\"after\":%lld%s}\n",
      cmd,
      (int)getpid(),
      id,
      a,
      flags & O_APPEND ? 1 : 0,
      (long long)st.st_size,
      before_field
    )
  );
  if (fd < 1024) snprintf(sinks[fd], sizeof sinks[fd], "%s", id);
  if (!list_of(list, sizeof list) || strchr(abs, '\n')) return;
  int f = real_open(list, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600);
  if (f < 0) return;
  int len = snprintf(line, sizeof line, "%s\t%llu\t%s\n", id, (unsigned long long)st.st_ino, abs);
  if (len > 0 && len < (int)sizeof line) (void)!write(f, line, (size_t)len);
  real_close(f);
}

/** As a command starts, and as the call ends: how big the call's redirected files are now, each when it changed. */
static void grown(void) {
  static struct { char id[24]; long long size; } seen[256];
  char list[160];
  if (!call[0] || !real_open || !list_of(list, sizeof list)) return;
  int f = real_open(list, O_RDONLY | O_CLOEXEC);
  if (f < 0) return;
  // All of it: a call's list is a line a redirect it made.
  size_t size = 0, cap = 16384;
  char *text = malloc(cap);
  for (ssize_t n; text && (n = read(f, text + size, cap - size - 1)) != 0;) {
    if (n < 0) {
      if (errno == EINTR) continue;
      break;
    }
    size += (size_t)n;
    if (size + 1 == cap) {
      char *more = realloc(text, cap *= 2);
      if (!more) break;
      text = more;
    }
  }
  real_close(f);
  if (!text) return;
  text[size] = 0;
  static int (*real_stat)(const char *, struct stat *);
  if (!real_stat) real_stat = dlsym(RTLD_NEXT, "stat");
  for (char *line = text, *next; *line; line = next) {
    next = strchr(line, '\n');
    if (!next) break;  // a line still being written
    *next++ = 0;
    char *id = line, *ino = strchr(id, '\t'), *abs = ino ? strchr(ino + 1, '\t') : NULL;
    if (!abs) continue;
    *ino++ = 0, *abs++ = 0;
    struct stat st;
    if (real_stat(abs, &st) != 0 || (unsigned long long)st.st_ino != strtoull(ino, NULL, 10)) continue;
    int slot = -1;
    for (int i = 0; i < 256; i++) {
      if (strcmp(seen[i].id, id) == 0) {
        slot = i;
        break;
      }
      if (slot < 0 && !seen[i].id[0]) slot = i;
    }
    if (slot < 0) continue;
    if (strcmp(seen[slot].id, id) == 0 && seen[slot].size == (long long)st.st_size) continue;
    snprintf(seen[slot].id, sizeof seen[slot].id, "%s", id);
    seen[slot].size = (long long)st.st_size;
    char out[256];
    emit(out, snprintf(out, sizeof out, "{%s,\"p\":%d,\"redirect\":\"%s\",\"size\":%lld}\n", call, (int)getpid(), id, (long long)st.st_size));
  }
  free(text);
}

int open(const char *path, int flags, ...) {
  if (!real_open) real_open = dlsym(RTLD_NEXT, "open");
  if (!real_close) real_close = dlsym(RTLD_NEXT, "close");
  if (!real_fcntl) real_fcntl = dlsym(RTLD_NEXT, "fcntl");
  mode_t mode = 0;
  if (flags & (O_CREAT | O_TMPFILE)) {
    va_list ap;
    va_start(ap, flags);
    mode = va_arg(ap, mode_t);
    va_end(ap);
  }
  if (path && strcmp(path, "/dev/null") == 0 && (flags & O_ACCMODE) == O_WRONLY) {
    int saved = errno;
    int fd = keeper(flags);
    errno = saved;
    if (fd >= 0) return fd;
  }
  if (path && cmd[0] && (flags & O_ACCMODE) == O_WRONLY && strncmp(path, "/trace/", 7) != 0) {
    char id[24] = {0};
    int had_before = 0;
    if (flags & O_TRUNC) {
      int saved = errno;
      had_before = snapshot_before(path, id, sizeof id);
      errno = saved;
    }
    int fd = real_open(path, flags, mode);
    if (fd >= 0) {
      int saved = errno;
      redirected(fd, path, flags, had_before, had_before == 1 ? id : NULL);
      errno = saved;
    } else if (had_before == 1) {
      int saved = errno;
      char dest[96];
      snprintf(dest, sizeof dest, "/trace/bakeoff/before/%s.txt", id);
      unlink(dest);
      errno = saved;
    }
    return fd;
  }
  return real_open(path, flags, mode);
}

/** bash made a keeper's pipe one of the command's fds: say which, when it is stdout or stderr. */
static void moved(int from, int to) {
  if (from < 0 || from >= 1024 || to < 0 || to >= 1024) return;
  memcpy(sinks[to], sinks[from], sizeof sinks[to]);
  if (sinks[to][0] && (to == 1 || to == 2) && call[0]) {
    char line[160];
    // A redirect's id starts with r; a /dev/null keeper's is its pid's.
    const char *key = sinks[to][0] == 'r' ? "redirect" : "null";
    emit(line, snprintf(line, sizeof line, "{%s,\"p\":%d,\"%s\":\"%s\",\"fd\":%d}\n", call, (int)getpid(), key, sinks[to], to));
  }
}

int dup2(int from, int to) {
  if (!real_dup2) real_dup2 = dlsym(RTLD_NEXT, "dup2");
  int r = real_dup2(from, to);
  if (r >= 0 && from != to) {
    int saved = errno;
    moved(from, to);
    errno = saved;
  }
  return r;
}

int close(int fd) {
  if (!real_close) real_close = dlsym(RTLD_NEXT, "close");
  if (fd >= 0 && fd < 1024) sinks[fd][0] = 0;
  return real_close(fd);
}

int fcntl(int fd, int command, ...) {
  if (!real_fcntl) real_fcntl = dlsym(RTLD_NEXT, "fcntl");
  va_list ap;
  va_start(ap, command);
  long arg = va_arg(ap, long);
  va_end(ap);
  int r = real_fcntl(fd, command, arg);
  if (r >= 0 && (command == F_DUPFD || command == F_DUPFD_CLOEXEC)) {
    int saved = errno;
    if (fd >= 0 && fd < 1024 && r < 1024) memcpy(sinks[r], sinks[fd], sizeof sinks[r]);
    errno = saved;
  }
  return r;
}

/** As the shell starts: LD_PRELOAD out of its environment, so what it runs neither loads this nor sees it. */
__attribute__((constructor)) static void start(void) { unsetenv("LD_PRELOAD"); }
