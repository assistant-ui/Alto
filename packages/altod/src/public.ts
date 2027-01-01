// altod's published types: its options, the host it starts, and what a program that runs altod inside its own process
// gives it and may ask of it (README, "Inside another program"). What is named unstable_ or Unstable is experimental:
// it changes without notice.

export interface AltodOptions {
  /** Where altod keeps everything: its records, the builds, each file's box folder and the host's folder for it. */
  dataDir: string;
  /** The origin shells reach this host at: https://<host> (http only for localhost or 127.0.0.1). */
  origin: string;
  /** Says it's a server that stays up (alto_always_on): Alto's New counts it as one. */
  alwaysOn?: boolean;
  /** Says it's on the owner's own network (alto_local_network): its apps' frames get the local network. */
  localNetwork?: boolean;
  /** callMs: wall time for one call into a file's box, but for an agent's tool call, and for starting it. memoryMb: the box's memory before it's stopped. */
  limits?: { callMs?: number; memoryMb?: number };
  /** The most each file's own SQLite may hold: the cloud's 256 MB unless given. */
  storageBytes?: number;
  /** How long a file's box stays up with no requests. */
  idleTimeoutMs?: number;
  /** The most files whose boxes run at once; past it a call to another file stops the one idle longest, or gets 503 host-busy when none is idle. */
  maxBoxes?: number;
  /** Each line about a file, its app's own among them: as the app wrote it, so make it safe before you print it. */
  onLog?: (file: string, line: string) => void;
  log?: (line: string) => void;
  /** The program altod runs in, in place of a password and altod's own doors. */
  unstable_owner?: UnstableOwner;
}

/** A host that runs. */
export interface Altod {
  readonly origin: string;
  /** Answers a request at the host's doors. With unstable_owner it has none, and every request gets 404. */
  fetch(request: Request): Promise<Response>;
  /** Wakes files for their schedules from now on: call it once the host is serving. */
  start(): void;
  /** Stops every box. Each file stays. */
  close(): Promise<void>;
  /**
   * A call by the program altod runs in, which has checked who it is from: a request on alto-host/v1
   * (`<origin>/alto-host/v1/actor/<file id>/…`, `/bundles/<hash>`, `/actors`, `/files`), answered as a shell's is, or one
   * for a kept build at the address `/files` lists (`<origin>/apps/<hash>.wbn`). A call to a file
   * that names no build in x-alto-client-hash runs on the one the file has. Needs unstable_owner.
   */
  unstable_asOwner(request: Request, caller?: UnstableCaller): Promise<Response>;
  /**
   * Takes over a file whose folders the program has put in place: boxes/<id>/liveworker.sqlite, and host.sqlite and blobs/
   * in host/<id>/. Its app's `build` is kept here already (PUT /bundles/<hash>). Throws why not, and then the file isn't
   * here and its folders stay. Needs unstable_owner.
   */
  unstable_takeFile(file: TakenFile): Promise<void>;
  /** Gives a file up: its box stops and altod knows it no more, but both its folders stay. Nothing happens for one that isn't here. Throws
   * when an update of it failed and couldn't be undone yet. Needs unstable_owner. */
  unstable_leaveFile(file: HostedFile): Promise<void>;
  /**
   * Puts a file on a build of its app that is kept here, an older one too, with its data as it is: the way back from a bad
   * build. An older build gets no onUpgrade. The next move up runs it again, from that build. Every build that is newer and here
   * now is held back: no page and no feed moves the file to it, until the program names it. One newer than all of those isn't.
   * Answers the build the file runs; throws why not, as for a build its publisher withdrew, and then the file is as it was.
   * `unchecked`: the publisher couldn't be asked about that, and why. Needs unstable_owner.
   */
  unstable_runBuild(file: HostedFile & { build: string }): Promise<{ build: string; unchecked?: string }>;
}

/** A file here, and the app it is a file of, by the DID the app's files are kept under: for one that moved to another DID, its first here. */
export interface HostedFile {
  app: string;
  id: string;
}

/** A file from another host, as unstable_takeFile takes it over. */
export interface TakenFile extends HostedFile {
  /** The hash of the build its data is from: the one that ran on it last. */
  build: string;
  /** Its app's home file, of which an app has one. */
  home?: boolean;
  /** When it was made and last changed, in milliseconds since 1970. */
  created: number;
  updated: number;
}

/** The program altod runs in, which answers for who its owner is. With it, altod has no password and serves no door of its own. */
export interface UnstableOwner {
  /** The user id every app here sees as its caller. It names the owner in what apps save, so it never changes. */
  id: string;
  /** What apps show for that id. A new one counts from the next start. */
  name: string;
  /**
   * What answers a file's env.alto.host.call(name, payload), asked once each time the file opens. Undefined: the file has
   * no env.alto.host. `name` and `payload` are the app's word, and
   * nothing says whose call set it off: a viewer's or an agent's can. The app gets what it returns (JSON); what it throws goes to
   * altod's log alone.
   */
  hostCall?: (file: HostedFile) => ((name: string, payload: unknown) => unknown) | undefined;
  /**
   * The file's sealing key (env.alto.sealKey()): 32 bytes as 43 base64url characters, always the same for a file. Asked
   * at each call; altod keeps it nowhere. Without it altod makes each file a key of its own and keeps it in the data folder.
   */
  sealKey?: (file: HostedFile) => string | Promise<string>;
  /**
   * How an app's files follow its feed, by the app's DID (as in HostedFile): "same-hosts" (unless given) takes each new build but one that
   * lets its backend reach more hosts, which waits until the owner opens the file in Alto; "all" takes that too; "none"
   * leaves the files where a call put them.
   */
  updates?: (app: string) => "all" | "same-hosts" | "none";
  /**
   * Whether the copy of a file from before its last update stays for 14 days (unless given), by the app's DID. False: it
   * goes once the new build has started on the file, for an app whose people must be able to take something out for good.
   */
  keepsUpdateCopy?: (app: string) => boolean;
  /** Hears why an app's files, or one of them (`id`), aren't on its feed's newest build. Once for each reason, as the log does. */
  onUpdateProblem?: (problem: { app: string; id?: string; message: string }) => void;
}

/** Who a call in process is from: the owner, whom the calling program checked itself. */
export interface UnstableCaller {
  /**
   * The app whose files it may reach, by its DID: never the request's own word. Without it, only what
   * names no app answers: `/files`, `/logins` and the kept builds.
   */
  app?: string;
  /** The web origin it came from, where the program checked that. The app sees it as Origin, and in env.alto.origins. */
  origin?: string;
  /** The owner's agent it is from: 1 to 32 lowercase letters, digits and dashes. The app sees via "cli" and this name. */
  agent?: string;
  /** "viewer": its page only shows the file (a token's own cap), so it runs as a viewer whatever the request says. */
  cap?: "viewer";
  /**
   * Its page is a view or locked screen of the app (a token's own screen), opened with the build `hash` on `file`, named in full
   * (`<host>-<Class>-<key>`). The call runs as a viewer's, on that build alone (409 build-changed on another), and reaches
   * the file's _info and the methods the screen lists.
   */
  screen?: { type: string; action: string; hash: string; file: string };
  /** The program's own call, never one it passes on: the app sees the roles `owner` and `host`. */
  host?: boolean;
}
