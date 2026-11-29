export { theme, type ColorScheme } from "./theme";
export declare class CloudError extends Error {
    readonly code: string;
    readonly status: number;
    readonly details: Record<string, unknown>;
    constructor(code: string, message: string, status?: number, details?: Record<string, unknown>);
}
/** What is selected in an app (appos.setSelection): the words, and where they are. */
export interface Selection {
    /** Where the text is: the file's address, or the app's own link to the document in it. No spaces. */
    address: string;
    /** The first and last line of it there, counting from 1. */
    lines?: [number, number];
    text: string;
}
/** What is selected in the app that shows this page, with that app as the shell names it (appos.onSelection). */
export interface EmbeddedSelection extends Selection {
    app: {
        did: string;
        name: string;
    };
}
/**
 * The file this frame runs: one instance of the app. Local live files of one
 * app share its origin's storage, so keep each one's data under its id.
 * The primary live file (the app's first) owns what the origin held before
 * live files existed. A cloud live file is a LiveWorker someone shared: open it with
 * appos.liveWorkers.open(liveFile.actor).
 */
/** One file in appos.files.all(): where it is and what it is, never its data. */
export interface IndexedFile {
    key: string;
    title: string;
    /** `ext`: the app's appos.extension, shown after the name; never part of it. */
    app: {
        did: string;
        name: string;
        icon?: string;
        ext?: string;
    };
    /** "device", "cloud" or a host's name. */
    host: string;
    hostLabel: string;
    /** Where it is stored, in words. */
    location: string;
    size?: number;
    /** When it was last opened on this device. */
    at?: number;
    shared?: true;
    /** A workspace: how many files it names. */
    workspace?: number;
    /** Its app isn't on this device yet: opening the file gets it. */
    install?: true;
    /** Open to the web (appos.requestOpenWeb()); the Files app closes it with appos.files.closeOpenWeb(key). */
    openWeb?: true;
    /** The user's role in it, when its host says. The owner renames, moves, shares and deletes it. */
    role?: "owner" | "editor" | "viewer";
    /** The folder it is in on its host, by id; at the top when absent. */
    folder?: string;
    /** Its address, for whoever may open it: <host>/<owner's handle>/<folders>/<name>.<ext>. */
    url?: string;
}
/**
 * One of this app's own files (appos.files.list(), appos.files.recent()): what it is and where, never its data. Open
 * it with appos.files.open(file.address).
 */
export interface AppFile {
    name: string;
    /** Its folder's path on its host ("Work/Plans"); "" at the top, and for a file someone shared with the person. */
    folder: string;
    /** Where it is, as people read it: "appOS cloud", "This device" or a host's name. */
    host: string;
    /** When it last changed (ms), to the minute, when its host keeps that (the appOS cloud does). */
    updatedAt?: number;
    /** When the person last opened it on this device (ms). */
    openedAt?: number;
    /** Someone besides its owner is in it, it is someone else's, or it is shared by link. */
    shared: boolean;
    /**
     * Its address (https://<host>/<owner's handle>/<folders>/<name>.<ext>), which changes when it is renamed or moved;
     * or, for a file without one yet (on another host, or on this device), a stand-in only appos.files.open() takes.
     */
    address: string;
}
/** A folder on a host (appos.files.all()). `parent` is "" at the top. */
export interface IndexedFolder {
    id: string;
    host: string;
    name: string;
    parent: string;
}
/**
 * appos.files.all(): every host (this device first), every file and the hosts' folders. A host with `folders`
 * keeps folders and names; one with `trash` moves a deleted file to Trash.
 */
export interface FileIndex {
    hosts: {
        id: string;
        label: string;
        folders?: true;
        trash?: true;
    }[];
    files: IndexedFile[];
    folders: IndexedFolder[];
}
/** A file in Trash (appos.files.trash()): deleted for good at `purgeAt`. */
export interface TrashedFile {
    key: string;
    title: string;
    app: {
        did: string;
        name: string;
        icon?: string;
    };
    host: string;
    deleted: number;
    purgeAt: number;
}
export interface LiveFile {
    id: string;
    kind: "local" | "cloud";
    primary: boolean;
    /** A cloud live file: its LiveWorker's id (the wire name is still `actor`). */
    actor?: string;
    /** A workspace (appos.multiple): the LiveWorkers it names, on any hosts. Open each and merge them. */
    actors?: string[];
    title?: string;
}
/**
 * appos.files.open(): the shell's file picker. This app's files on every host the user is signed in to, and New (on
 * the host the user picks). Resolves to what the user picked or made, or null when they cancelled. Apps with
 * appos.multiple may ask for several; the shell saves them as a workspace. `kind`: one of the app's LiveWorker
 * classes; the sheet lists and makes only files of it. Each file shows the name its LiveWorker's title() method
 * gives, when it has one.
 *
 * appos.files.open(address): opens one of this app's own files (an `address` from appos.files.list() or recent())
 * in its own tab, as Recent files does, once the shell finds it among this app's files the person can reach. Rejects
 * with CloudError "no-file" for any other address: another app's file, one they can't reach, or nothing.
 */
declare function openFiles(address: string): Promise<void>;
declare function openFiles(options?: {
    multiple?: boolean;
    kind?: string;
}): Promise<{
    ids: string[];
    workspace?: string;
} | null>;
/**
 * Shows the page at `path` of the app with DID `app` in `slot`, a box of this page's that is the page's place: as wide
 * as the slot, and as tall as the page's content (the slot's height is set to it). The shell runs the page as a frame of
 * its own app, laid over the slot, so it keeps its own storage, files and grants, and this page never reaches into it.
 * The app has to list `path` in its manifest's appos.embeddable. `remove()` takes it away. Outside a shell, nothing.
 */
declare function embed(slot: HTMLElement, app: string, path: string): {
    remove(): void;
};
/**
 * Tells the pages this one shows (appos.embed) what is selected here, as it changes: the words, the address of what
 * they are in, and their lines there. null: nothing is selected. Nothing comes back.
 */
declare function setSelection(selection: Selection | null): void;
/**
 * For a page another app shows (appos.embed): `fn` hears what is selected in that app, now and each time it changes
 * (null for nothing), with the app. Never called in a page no app shows. Returns the unsubscribe.
 */
declare function onSelection(fn: (selection: EmbeddedSelection | null) => void): () => void;
declare function ready(): Promise<{
    version: string;
    build?: number;
    previousVersion?: string;
    upgrade?: {
        from: string;
        to: string;
    };
}>;
/** A small modal sheet inside the app's frame. */
export declare function showSheet(opts: {
    title: string;
    text: string;
    actions?: {
        label: string;
        primary?: boolean;
        run: () => void | Promise<void>;
    }[];
    dismissable?: boolean;
}): void;
/** Shows the built-in sheet for a cloud problem the user can act on (`liveWorkerPath`: the LiveWorker the call went to). */
export declare function explain(error: CloudError, liveWorkerPath?: string): void;
/**
 * The app's backend. It has no URL: `fetch()` can't reach it, so a URL that
 * came from anywhere (a link, a message, another site) never becomes a call
 * to it. Paths name a LiveWorker and what to send it:
 *
 *   /whoami
 *   /actors                    GET: the user's LiveWorkers; POST /actors/<Class>: a new one
 *   /actor/<id>/<path>         one LiveWorker
 */
export declare const backend: {
    /** Sends a request to the backend; resolves to its streamed response. */
    fetch(input: string | Request, init?: RequestInit): Promise<Response>;
    /** A WebSocket to the backend, relayed by the shell. */
    connect(path: string, protocols?: string | string[]): Promise<BackendSocket>;
};
/** A WebSocket-like socket over the handle: send, close, open/message/close/error events. */
export declare class BackendSocket extends EventTarget {
    #private;
    private readonly port;
    private readonly id;
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState: number;
    protocol: string;
    binaryType: "arraybuffer";
    onopen: ((e: Event) => void) | null;
    onmessage: ((e: MessageEvent) => void) | null;
    onclose: ((e: CloseEvent) => void) | null;
    onerror: ((e: Event) => void) | null;
    constructor(port: MessagePort, id: number);
    send(data: string | ArrayBuffer | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
    /** @internal */
    _opened(protocol: string): void;
    /** @internal */
    _message(data: string | ArrayBuffer): void;
    /** @internal */
    _closed(code: number, reason: string, clean: boolean): void;
}
export type LiveWorkerRole = "owner" | "editor" | "viewer";
export interface LiveWorkerEntry {
    id: string;
    /** The LiveWorker's class, as appos.actors names it. */
    name: string;
    /** The signed-in user's role in it. */
    role: LiveWorkerRole;
    /** Opens the app on this LiveWorker, for people who hold a role in it. */
    url?: string;
}
export interface LiveWorkerInfo {
    id: string;
    className: string;
    owner: string;
    isOwner: boolean;
    /** The signed-in user's roles here. */
    roles: LiveWorkerRole[];
    /** The owner sees every grant: user → role. */
    grants?: Record<string, "editor" | "viewer">;
    running?: {
        version: string;
        build?: number;
        hash: string;
    };
    /** A newer build a member asked for, waiting for the owner. */
    pending?: {
        version: string;
        build?: number;
        hash: string;
        by: string;
        denied: boolean;
    };
    /**
     * Open to the web (appos.requestOpenWeb()): since when, and `url`, the file's address plus ".git", where git's smart
     * HTTP reaches it from anywhere (no url while the file has no address yet); else null.
     */
    openWeb?: {
        url?: string;
        since: number;
    } | null;
}
/** A person in a LiveWorker, to show: never an email. */
export interface LiveWorkerProfile {
    id: string;
    role: LiveWorkerRole;
    name?: string;
    image?: string;
}
/** A connection to one LiveWorker: RPC, fetch and a live socket, each with the user's claims. */
export declare class LiveWorker {
    readonly id: string;
    readonly path: string;
    /** The signed-in user's roles, as of open(). */
    roles: LiveWorkerRole[];
    constructor(id: string);
    /** backend.fetch() to the LiveWorker's own fetch handler, at `sub` under it. Problems the user can act on get the SDK's sheets. */
    fetch(sub?: string, init?: RequestInit): Promise<Response>;
    /** Calls a method of the LiveWorker's class. Throws CloudError on failure. */
    call<T = unknown>(method: string, ...args: unknown[]): Promise<T>;
    /** A WebSocket to the LiveWorker's fetch handler. */
    websocket(sub?: string, protocols?: string | string[]): Promise<BackendSocket>;
    /**
     * The owner and members to show: [{ id, role, name?, image? }]. `name` and
     * `image` (an https avatar URL) come from each person's assistant-ui
     * account; someone who never signed in to appOS has only id and role.
     * The backend reads the same list with env.appos.profiles(). Cloud LiveWorkers only.
     */
    profiles(): Promise<LiveWorkerProfile[]>;
    /** Owner, roles, the build it runs. Shows the owner a newer build a member asked for (Approve / Deny). */
    info(): Promise<LiveWorkerInfo>;
}
/**
 * A link that opens this app on LiveWorker `id` and gives whoever opens it `role`
 * (editor by default; viewers can share only as viewers). The app shows it
 * in its own share sheet.
 */
declare function share(id: string, role?: "editor" | "viewer"): Promise<string>;
/**
 * Opens appOS's Share sheet for LiveWorker `id`: the people on it with their role
 * and the link each joined by, and, for its owner, the share links (new,
 * copy, revoke). The same sheet for every app; resolves once it is shown.
 */
declare function openShare(id: string): Promise<void>;
/** What appOS tells the page when the person's role in a LiveWorker changed: role null once they lost access. */
export interface AccessChange {
    actor: string;
    role: LiveWorkerRole | null;
}
/**
 * Calls `fn` when appOS finds the signed-in person's access to a LiveWorker
 * changed (revoked, or they left on another device). Returns an unsubscribe.
 */
declare function onAccess(fn: (change: AccessChange) => void): () => void;
export type LiveTextStatus = {
    state: "connecting";
} | {
    state: "live";
    peers: number;
} | {
    state: "offline";
    message: string;
} | {
    state: "error";
    code: string;
    message: string;
};
/** The text of the live file this frame runs, when it is shared by link (appos.liveText()). */
export declare class LiveText {
    #private;
    /** The link that opens this file, to copy and send. */
    readonly url: string;
    /** @internal */
    constructor(port: MessagePort, url: string);
    /** The file's text as this frame last saw it; undefined until loaded(). */
    get data(): string | undefined;
    get rev(): number;
    get status(): LiveTextStatus;
    /** Resolves with the file's text once the cloud has sent it. */
    loaded(): Promise<string>;
    /** Runs `fn` with the text whenever someone else changed the file. */
    onChange(fn: (data: string) => void): () => void;
    /** Runs `fn` when the connection changes (connecting, live with N people, offline). */
    onStatus(fn: (s: LiveTextStatus) => void): () => void;
    /** Replaces the file's text for everyone. Resent after a reconnect until the cloud confirms it. */
    save(data: string): void;
    /** True while a local write is not yet in the cloud. */
    get saving(): boolean;
    close(): void;
}
declare function liveText(): Promise<LiveText | undefined>;
/**
 * Moves the file this frame runs to the appOS cloud as a live file holding
 * `data` (text, at most 512 KB), and returns its link. Anyone with the link
 * opens the file and edits it live; no sign-in. Already live: its link.
 * Afterwards appos.liveText() connects to it.
 */
declare function shareFile(data: string): Promise<{
    url: string;
    created: boolean;
}>;
export type Capability = "ai" | "microphone";
export type PermissionState = "granted" | "denied" | "prompt";
export type StreamPart = {
    type: string;
    [k: string]: unknown;
};
/**
 * One AI call to the shell (the "appos:ai" port): AI SDK LanguageModelV4
 * call options in (prompt, tools, maxOutputTokens…; no headers or signal),
 * its stream parts out. `model` is a hint: the provider the user set up
 * decides. Errors with code "not-configured" mean no AI is set up; offer
 * appos.openSettings(). The AI SDK model on top is appos-client/ai-sdk.
 */
export declare function aiCall(options: Record<string, unknown>, model?: string, signal?: AbortSignal): ReadableStream<StreamPart>;
/** Text deltas for one prompt: `for await (const t of appos.ai.stream({ prompt: "Hi" }))`. */
declare function aiStream(opts: {
    prompt: string;
    system?: string;
    model?: string;
    maxOutputTokens?: number;
}): AsyncGenerator<string>;
export type VoiceEvent = {
    event: "listening";
    provider: string;
    onDevice: boolean;
    downloading?: boolean;
} | {
    event: "level";
    level: number;
} | {
    event: "partial";
    text: string;
    start: number;
} | {
    event: "final";
    text: string;
    start: number;
    end: number;
    speaker?: number;
} | {
    event: "error";
    code: string;
    message: string;
} | {
    event: "end";
};
/**
 * Live transcription. The shell holds the mic and the provider; the app gets
 * text. Times are seconds since listening started. Ends with an "end" event
 * (after an "error" one when it failed).
 */
declare function transcribe(options: {
    language?: string;
    keyterms?: string[];
}, onEvent: (e: VoiceEvent) => void): {
    stop(): void;
    ended: Promise<void>;
};
export declare const appos: {
    /** The app's backend: backend.fetch(path), backend.connect(path). No URL reaches it. */
    backend: {
        /** Sends a request to the backend; resolves to its streamed response. */
        fetch(input: string | Request, init?: RequestInit): Promise<Response>;
        /** A WebSocket to the backend, relayed by the shell. */
        connect(path: string, protocols?: string | string[]): Promise<BackendSocket>;
    };
    /** The app's LiveWorkers: create, open, list, grant, revoke, launched (appos.actors in the manifest). */
    liveWorkers: {
        /**
         * A new LiveWorker of class `name`, owned by the user, on their default host.
         * `host` says where it went: "cloud" or the host's name.
         */
        create(name: string): Promise<LiveWorkerEntry & {
            url: string;
            host: string;
        }>;
        /** A connection to a LiveWorker the user holds a role in. Rejects with "not-member" otherwise. */
        open(id: string): Promise<LiveWorker>;
        /** The LiveWorkers the user owns or holds a role in, on every host. */
        list(): Promise<LiveWorkerEntry[]>;
        /** Owner only: gives `user` a role in LiveWorker `id`. */
        /** Owner only: gives `user` (their appOS ID) a role in LiveWorker `id`. */
        grant(id: string, user: string, role: "editor" | "viewer"): Promise<void>;
        /** Owner only: takes `user`'s role in LiveWorker `id` away. */
        revoke(id: string, user: string): Promise<void>;
        /**
         * The LiveWorker a share link opened this app on, joined with the link's key
         * (once per launch). Undefined when the app was not opened from one.
         */
        launched(): Promise<LiveWorker | undefined>;
    };
    /** A share link to a LiveWorker for a role: share(id, "viewer"). */
    share: typeof share;
    /** appOS's Share sheet for a LiveWorker: openShare(id). */
    openShare: typeof openShare;
    /** Hears when the person's access to a LiveWorker changed: onAccess(({ LiveWorker, role }) => …). */
    onAccess: typeof onAccess;
    /** { version, previousVersion }: previousVersion only on the first launch after an update. */
    ready: typeof ready;
    /** This build's manifest version (after ready()). */
    readonly version: string | undefined;
    /** This build's appos.build, if the app has builds (after ready()). */
    readonly build: number | undefined;
    /**
     * Asks the shell for this app's newest build now (the app's server said it
     * is too old, or the app came back into view): the shell checks the app's
     * update feed and applies what it lists at once, relaunching this frame.
     * Answers when there was nothing to apply ("none"), or the check failed.
     */
    checkForUpdate(): Promise<{
        status: string;
        version?: string;
        build?: number;
        error?: string;
    }>;
    /**
     * What this origin ran before, on the first launch after an update (after
     * ready()): the version, or "0.0.1 (12)" for apps with builds.
     */
    readonly previousVersion: string | undefined;
    /** Runs once, on the first launch after an update: migrate local data here. */
    onUpgrade(fn: (from: string, to: string) => void | Promise<void>): void;
    /**
     * The data a file link opened this app with (/a/<did>/<name>#d=<data>),
     * the first time it is asked: base64url text in the app's own format. The
     * file is local and the link reopens it, so fill the file only when it is
     * new. It came from a link: treat it as untrusted input.
     */
    launchData(): string | undefined;
    /**
     * The live file this frame runs, connected: load with loaded(), write with
     * save(), hear others with onChange(). Undefined when the file is not live
     * (see shareFile()).
     */
    liveText: typeof liveText;
    /** Moves this frame's file to the cloud as a live file; resolves to its link. */
    shareFile: typeof shareFile;
    /** The live file this frame runs; undefined in appOS from before live files. */
    liveFile(): Promise<LiveFile | undefined>;
    /** The person's files of this app: the shell's Open and New dialogs, and this app's own list of them. */
    files: {
        /** The shell's Open dialog, or with an address, one of this app's own files in its tab (see openFiles). */
        open: typeof openFiles;
        /**
         * This app's files the person owns or that are shared with them, on every host the shell is signed in to and this
         * device, by name: what each is and where, never its data. Only this app's own type: other apps' files come only
         * through the shell's Open dialog. `folder`: only those in that folder ("" the top, "Work/Plans" deeper).
         */
        list({ folder }?: {
            folder?: string;
        }): Promise<AppFile[]>;
        /** This app's files the person opened on this device lately, newest first: `limit` of them (10; at most 50). */
        recent({ limit }?: {
            limit?: number;
        }): Promise<AppFile[]>;
        /**
         * The shell's New dialog: the user picks a host, a folder and a name, and the shell makes a file of this app
         * there (of `kind`, one of the app's LiveWorker classes, when given). Resolves to its LiveWorker id (open it with
         * appos.liveWorkers.open(id)), or null when the user cancelled. The app never sees the user's other files.
         */
        create({ kind }?: {
            kind?: string;
        }): Promise<{
            id: string;
        } | null>;
        /**
         * The Files app only (did:web:appos.assistant-ui.workers.dev:apps:files):
         * every file of every app, on this device and every host, read-only:
         * where each is, never its data. Other apps get CloudError "forbidden".
         */
        all(): Promise<FileIndex>;
        /** The Files app only: opens a file all() listed in its own app, in a tab. */
        openInApp(key: string): Promise<void>;
        /** The Files app only: closes a file all() listed as openWeb to the web. */
        closeOpenWeb(key: string): Promise<void>;
        /**
         * The Files app only: renames a file. Names are unique in a folder by name alone; a taken one rejects with
         * CloudError "name-taken". Resolves to the name it has now.
         */
        rename(key: string, name: string): Promise<string>;
        /** The Files app only: moves a file into a folder on its host ("" for the top). */
        move(key: string, folder: string): Promise<void>;
        /**
         * The Files app only: deletes a file. Its owner's goes to Trash where its host has one ("trash") and for good
         * elsewhere ("delete"); anyone else's leaves their view on this device ("remove") and stays for its owner.
         */
        delete(key: string): Promise<"trash" | "delete" | "remove">;
        /** The Files app only: opens the shell's Share sheet on a file (its people, roles and links). */
        share(key: string): Promise<void>;
        /** The Files app only: the files in Trash, newest first. */
        trash(): Promise<TrashedFile[]>;
        /** The Files app only: back from Trash, in its folder (or at the top), its name suffixed if it was taken. */
        restore(key: string): Promise<void>;
        /** The Files app only: deletes a file in Trash for good, for everyone. */
        purge(key: string): Promise<void>;
        /** The Files app only: the shell's New dialog at a host and folder; the user picks the app. The file opens in it. */
        newFile(host: string, folder?: string): Promise<boolean>;
        /** The Files app only: deletes every file in Trash for good. */
        emptyTrash(): Promise<void>;
        /** The Files app only: a host's folders. Folders only organize; sharing is per file. */
        folders: {
            create(host: string, name: string, parent?: string): Promise<IndexedFolder>;
            rename(host: string, id: string, name: string): Promise<IndexedFolder>;
            move(host: string, id: string, parent: string): Promise<IndexedFolder>;
            /** An empty folder only (CloudError "not-empty" otherwise). */
            delete(host: string, id: string): Promise<void>;
        };
    };
    /**
     * Makes a new file of this app and opens it in its own tab: through the shell's New dialog (host, folder, name)
     * when the app has LiveWorkers, else on this device. Null when the user cancelled the dialog.
     */
    newLiveFile(): Promise<{
        id: string;
        kind: "local" | "cloud";
    } | null>;
    /**
     * Opens another of this app's files (its id from liveFile()) in its own tab, as App info does: an app that
     * lists its own files opens one this way. Rejects with CloudError "no-file" for an id that isn't this app's.
     */
    openLiveFile(id: string): Promise<void>;
    /**
     * Asks appOS to open the file this frame runs (a LiveWorker in the appOS cloud) to the open web, for an app whose
     * manifest declares appos.openWeb. appOS shows its own prompt to the file's owner; the app never sets it. Answers
     * { open: true, url } (already open: no prompt), or { open: false } when the owner said no. `url` is the file's
     * address plus ".git" (none while the file has no address yet): git's smart HTTP there (`<url>/info/refs`,
     * `/git-upload-pack`, `/git-receive-pack`) reaches the LiveWorker's fetch() at that route, with no user the platform
     * vouches for (caller() is { roles: [], web: true }) and Authorization untouched: the app checks who they are. Every
     * refusal there answers as an address that names nothing. The owner closes it in App info or the Files app.
     */
    requestOpenWeb(): Promise<{
        open: boolean;
        url?: string;
    }>;
    /**
     * Local live files the user deleted since the app last ran: delete their data
     * (it shares this origin). Called once per launch with the ids.
     */
    onLiveFileRemoved(fn: (ids: string[]) => void | Promise<void>): void;
    /** Names the app in the SDK's sheets. */
    setName(name: string): void;
    /** Names the file this frame runs, as Home and the tab show it. */
    setTitle(title: string): Promise<void>;
    /**
     * A count for the shell to show on this app's tile or tab (unread items, say); 0 clears it. A whole number,
     * 0 or more. Nothing comes back, and a shell may show it or ignore it (appOS itself doesn't show it yet).
     * Outside a shell it does nothing.
     */
    setBadge(count: number): void;
    /** Another app's page in this one: embed(slot, did, path); see appos.embeddable in that app's manifest. */
    embed: typeof embed;
    /** What is selected here, for the pages this one shows: setSelection({ address, lines?, text }) or null. */
    setSelection: typeof setSelection;
    /** In a page another app shows: what is selected in that app, now and as it changes. */
    onSelection: typeof onSelection;
    /**
     * How many CSS px of the shell's own chrome (a host page's mark, say) cover the start of the app's header, from
     * the shell's hello: pad the header's start by it. 0 when the shell says nothing (appOS itself) or outside a shell.
     */
    markSpace(): Promise<number>;
    /**
     * Opens a web page (https) as a new top-level page with no opener: sign-in pages, docs, anything outside the
     * app. Call it from the tap or click itself. A popup the app's sandboxed frame opens inherits the sandbox,
     * and browsers won't show pages that send Cross-Origin-Opener-Policy there; the shell opens it instead.
     * Outside appOS it opens the page itself.
     */
    openExternal(url: string): Promise<void>;
    /** Opens appOS Settings (AI & voice, permissions), e.g. after a "not-configured" error. */
    openSettings(): Promise<void>;
    permissions: {
        /** The grant now: "prompt" until the user has answered. */
        query(cap: Capability): Promise<PermissionState>;
        /** Asks the user (the shell's prompt) if they never have; the answer is remembered per app. */
        request(cap: Capability): Promise<PermissionState>;
    };
    /** Language models through the shell (the "ai" capability). */
    /** Text deltas for one prompt. For the AI SDK, use apposModel() from appos-client/ai-sdk. */
    ai: {
        stream: typeof aiStream;
    };
    /** Live transcription through the shell (the "microphone" capability). */
    voice: {
        transcribe: typeof transcribe;
    };
    /** Light or dark, from the shell: get(), onChange(fn), autoApply(false). Applied to <html> by default. */
    theme: {
        get: () => import("./theme").ColorScheme;
        onChange: (fn: (scheme: import("./theme").ColorScheme) => void) => () => void;
        autoApply: (on: boolean) => void;
    };
};
export default appos;
