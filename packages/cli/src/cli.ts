import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { plainName, savedName, sentAs } from "./file-name.ts";
import { BOOLEANS, Usage, flag, has, parseArgs, refuseUnknownFlags, usageIn, type Args } from "./args.ts";
import { textFromStdin } from "./stdin-text.ts";
import { SignedOut, auth, bearer, hostOf, isLoopback, loginCommand, saveToken, signIn, signIns, signInAt, userName } from "./auth.ts";
import { NONE, attached, boardFor, boardLine, boardsFor, fullKey, sameBoardUrl, severalAttached, type Attached } from "./boards.ts";
import { BoardClient, Refused, agentAt, agentSays, refusedByCaller, type TaskRead } from "./client.ts";
import { boards, configDir, dropSessionState, forgetPositions, position, readJson, saveBoards, sessionState, updateSessionState, type BoardEntry } from "./config.ts";
import { register, registerWith, runHook } from "./hooks.ts";
import { stepForRun } from "./runs.ts";
import { shellFlag, shellWord } from "./shell.ts";
import { envHarness, envSession, identityOf } from "./identity.ts";
import { movedEndingRefusal } from "./moved-ending.ts";
import { serveMcp } from "./mcp.ts";
import { serveChannel } from "./channel.ts";
import { channelWatch } from "./channel-check.ts";
import { AGENT_SUBCOMMANDS, launches, mistaken, runAgent, type Setup } from "./agent.ts";
import { inboxOf, inboxText as waitingText, unreadWhy } from "./agent-inbox.ts";
import { leave, rename } from "./presence.ts";
import { addressOf, keepByCliUrl, pageCliUrl, resolveAddress } from "./address.ts";
import { AntigravityError, antigravityHearing, installAntigravity } from "./antigravity.ts";
import { runAntigravity, runListen } from "./antigravity-wake.ts";
import { CodexError, installCodex, type CodexInstall } from "./codex.ts";
import { runCodexWake } from "./codex-wake.ts";
import { TomlError } from "./codex-toml.ts";
import { settledSteps } from "./settled.ts";
import { TRIAGE_LANE, TriageClient, copyId, entriesText, triageClient, personalTriage, savePersonalTriage, sourceOf, type TriageEntry } from "./triage.ts";
import { WorkspaceClient, actorOfUrl, findWorkspace, workspaceText, type ProjectRef, type WorkspaceInfo } from "./workspace.ts";
import { compareWorkspaces, exportWorkspace, importWorkspace, markMoved, moveClient } from "./workspace-move.ts";
import { datesText, startOf as dayStart, withNamedDates, type Moved } from "./dates.ts";
import { STAYS_IN_SESSION, citeQuote, docHeader, replacedLines, sessionName, sessionText, sessionsText, severalOpen, withSection, type GoneLine, type OpenSession, type Session, type SessionDoc, type SessionMessage, type SessionView } from "./session.ts";
import { VIEW_HELP, checkViewSize, isView, viewArgs, viewCheck, viewRefusal } from "./view.ts";
import { filePlaces, findAttachment } from "./attachment.ts";
import { NO_WORKSPACE } from "./places.ts";
import { readSecret, redact, redactPlaces, redactedText } from "./redact.ts";
import { COMMAND_KEY, TASK_KEY_PATTERN, isOffline, type Agent, type DocumentResponse, type LogEntry, type Message, type Step, type Task } from "./protocol.ts";
import { DEFAULT_ROUTING, ROUTING_TEMPLATES, rulesText } from "./routing.ts";
import { startOf } from "./prompts.ts";
import { newEvents, stream } from "./stream.ts";
import { stoppedBy } from "./wake.ts";
import { NOT_NEEDED, SKILL_STARTED, connectPrompt, connectStart, durationMs, hearingOf, listening, pausedLine } from "./connect.ts";
import { claimPluginStream, pluginStreamAlive, streamAlive } from "./listening.ts";
import { alto, edition, cmd } from "./edition.ts";
import { joinedOf, markJoined, pluginOf, saveNamed } from "./join.ts";
import { OneBoard, printable, runAcross, runOnBoard, saidLine, type Effects } from "./remote.ts";
import { CLI_VERSION, forgetHeard, isUpdateRequired, movedLine, nudgeLine, updateLine, waitForUpdate } from "./update.ts";
import { autoUpdate, cliName, newsLine, selfUpdate } from "./self-update.ts";
import { INBOX, NEXT, UNVERIFIED_ASK, clip, inTriage, triageText, isGone, isTriage, memberName, projectPath, resolveProject, stepText, taskLine, threadText, type Check } from "./text.ts";
import { clock } from "./when.ts";
import { plainPasted } from "./pasted.ts";
import { CODE_USAGE, commandText, devicesText, findDevice, pairCommand, pairText, tellPaired, unpairCommand } from "./pairing.ts";
import { answerOf, byAgent, checkAgentMessage, checkEcho, checkMessage, checkOf, checkSessionMessage, checking, inPerson, pairedKeys, notePosted, signedFileHash, unverified } from "./trust.ts";
import { normalCode, sha256 } from "./signing.ts";

/** The package's version (package.json), as `board version` and `board mcp` give it. */
const VERSION: string = CLI_VERSION;

/** `board update` in the help: the Board CLI's, from its boards; the Alto CLI's, from the Alto site (edition.ts). */
const UPDATE_HELP = alto()
  ? `  board update                     The same as alto update: install the Alto CLI the Alto site serves, when it is
                                   newer than this one and a signed release; never an older one.`
  : `  board update                     Install the newest board CLI an attached board serves (each Board build serves its
                                   own), when it is newer than this one; never an older one. The CLI does this itself,
                                   in the background, at most once an hour and when board agent starts, and the next
                                   command says so in one line: board updated to <version>. BOARD_AUTO_UPDATE=0 turns
                                   that off. Only npm's global install updates itself; a checkout's CLI updates with
                                   git pull and packages/cli/scripts/install.sh.`;

/** How a session joins, in the help: with the board plugin, by board connect; with the Alto CLI's, from its start (join.ts autoJoin). */
const JOIN_STREAM_HELP = alto()
  ? "With the alto plugin every session's monitor follows the board from the session's start."
  : `In a session that hasn't joined (${cmd("connect")}) the plugin's\n                                   monitor waits quietly, and follows the board once it joins.`;
const JOIN_HELP = alto()
  ? `                                   With the alto plugin every session is on the board from its start, without this:
                                   its hooks act for it until board leave, and in Claude Code the plugin's monitor
                                   brings the events.`
  : `                                   With the board plugin in the session (on for every session, and quiet until one
                                   joins), this is how a session joins: its hooks act for it from then on, also at its
                                   resumes, until board leave. In Claude Code the plugin's monitor brings the events, and
                                   the session is told to start it with the skill board:connect (/board:connect, which
                                   runs board connect --monitor); in Codex and Antigravity the plugin's Stop hook hands
                                   it its news.`;

export const HELP = `board: read and write a board, follow its events, register this session on it.

Sign-in and boards
  board login [<url>] | logout [<url>] | whoami [<url>]  [--board <PREFIX>]
                                   Sign in with a board's host (the URL names it). Without one, every sign-in kept
                                   here: each attached board's host, and each other host or app (on a personal host)
                                   signed in here; login then only those with no sign-in yet. --board: that board's
                                   host alone. whoami: who you are on each.
  board attach <url> [--name <name> --prefix <PREFIX>] [--routing-template personal|assistant-ui] [--pair <code>]
                                   Attach a board (the URL is in its "Connect an agent" dialog), or by its file's
                                   address in Alto (https://<host>/<handle>/<folders>/<name>), or its page's URL
                                   from the address bar (https://<host>/a/<app>/<id>). A new board is set up
                                   with --name and --prefix. Signs you in first when needed. Your own workspace (its
                                   Triage and sessions) comes too, where the host lists one and none is attached here.
                                   --pair <code>: finds the device that showed it, as board pair does (the Connect
                                   dialog puts its own device's code here).
  board boards [--json]            The boards attached here, by prefix and name (--json: each one's URL too, the
                                   board's own, which a rename or a move of its file doesn't change).
  board detach <PREFIX>
  board pair <code> [--name <name>]
                                   Finds one of your devices by the code its Board page shows (the menu, This device)
                                   and prints the command that pairs it with this machine: sudo <node>
                                   <harness-launcher's bin.js> run pair <code> --key <key> --name <name>, by absolute
                                   paths, which you run yourself.
                                   From then on your words reach your agent as yours only when a device paired here
                                   signed them; any other message the board says is yours is marked unverified. The
                                   key comes from your boards and is shown only when it hashes to the code.
  board devices [remove <code>] [--json]
                                   The devices paired here (harness-launcher's /etc/harness-launcher/paired-keys.json,
                                   or harnessd's /etc/harnessd/paired-keys.json while that isn't there), each with its
                                   code; remove: prints the command, with sudo, that unpairs one no longer trusted
                                   from the list it is on.
  board routing [show]             Each board's rule for which new work it takes.
  board routing set <PREFIX> (<text> | --file <path> | --template <name>)
                                   Its owner sets it, or their own agent for them (unless they turned "My agent can
                                   change settings for me" off in Settings).
  (The board's own commands below: its setup, name, members, capabilities, internal names and lanes.)

Read (and the board's own commands below: its tasks, a task, its log, presence, Bosun's alerts)
  board thread <KEY> [--board <PREFIX>] [--json]
                                   A task's conversation (TRIAGE: the board's Triage), each message with its id, author,
                                   time, whole text and files (their ids, for board attachment get). Your owner's words
                                   are checked here against the devices paired here: one no paired device signed says
                                   it is unverified.
  board triage [--all] [--board <PREFIX>] [--json]
                                   Your own Triage's entries waiting to be placed (--all: placed ones too, with where they
                                   went), then the messages still in every attached board's Triage, oldest first: board,
                                   id, time, author, first line. A board that can't be read says why; the others still
                                   list. board thread TRIAGE --board <PREFIX> has a message whole.
  board triage attach <url> | detach
                                   Your own Triage, one per person beside your boards: what you write lands there first,
                                   and your agent places it (board place). Only you read it.
  board triage add <text> [--file <path>[,<path>…]] [--source typed|phone|pebble|voice|slack|cli]
                                   A new entry in Triage (a note from your phone, a script), with files if given
                                   (the text may then be left out). Placing it copies its files to the board.
  board triage remove <entry id>   An entry out of Triage for good (a test, a mistake); a copy placed on a board stays.
  board workspace [attach [<url>] | link <PREFIX> | unlink <PREFIX>] [--json]
                                   Your workspace: one file that links the boards you work across and holds Triage.
                                   attach: it, its Triage and every board it links, in one step (each board signs in as
                                   board attach does; without a URL, the workspace attached here). link: an attached
                                   board into it; unlink: out of it (its tasks stay where they are). Alone: its boards,
                                   and which are attached here.
  board workspace export <dir> [--from <url>] | import <dir> --to <url> | compare <url> <url>
                  | moved --to <url> [--from <url>] | moved --clear [--from <url>]
                                   Your workspace moved to another host, nothing lost: export writes every table's rows
                                   and every file into <dir>, counted and hashed; import puts them into an empty
                                   workspace, which checks each table and file before it opens; compare checks two.
                                   moved marks the old one (the attached one without --from): it then refuses all but
                                   its info and export and names the new one, which the Board page, this CLI and nomOS
                                   follow; --clear takes the mark off. Every id, position and the lane's seqs stay.
  board project link <BOARD>:<project> <BOARD>:<project>… | unlink <BOARD>:<project>… | links [--json]
                                   Projects on different boards of your workspace as one (LIFE:Alto AUI:Alto; a
                                   project by its name or path, Customers/Athena). Kept in your workspace, and only
                                   listed here: the Board page goes by category now and shows no projects. Each board
                                   keeps its own, and nobody else sees the link. unlink: each on its own again. links:
                                   every link.
  board project rename <BOARD>:<project> <new name>
                                   A project's new name on its board (AUI:Docs Handbook). It keeps its place, its
                                   sub-projects, its lane, its links and every task in it: tasks name it by its id.
  board dates [list] [--json] | set <name> <YYYY-MM-DD> [--why <text>] | remove <name>
                                   Named dates (in your workspace): a day named once ("Back from the trip") that snoozes and
                                   time waits follow: board snooze <KEY> --until '<name>' (or @<name>; step add|edit
                                   --until too). set: a new one, or one moved: every open snooze or wait that follows it
                                   on your boards moves with it, and each task's agent is asked to check it still holds.
                                   --why: what it is ("an estimate: not booked yet"). remove: what followed it
                                   keeps its time as a plain date.
  board session [show [<id> | --session <id>] | list] [--json]
                                   Your sessions (in your workspace): each a stretch of focused thinking with its own
                                   thread and the tasks it holds from any board. Several can be open at once, a tab of
                                   your owner's page each. Its owner's messages there stay there: answer them there, and
                                   never move them (board session move and board place refuse). One that asks for work:
                                   board add '<title>' --message <its id> --session <id> files the task (the board's add
                                   flags as ever), its description opening with their words quoted, when, and a link
                                   back; the session shows your reply under the message, "started <task>", its status
                                   live, and the task joins the session.
                                   Alone: the open one, its tasks and its thread (each message's files with their ids,
                                   for board attachment get); --session: that one.
                                   Every command below takes --session <id>, the session it is for (a session.message
                                   event names it). Without it: the one open; with several open it is refused, listing
                                   them, and nothing is written.
  board session start ['title'] [--minutes N]
                                   Open one, beside any open; --minutes: its time box (nothing ends it on time).
  board session say <text> [--session <id>] [--reply-to <message id>]
                                   A message in its thread: as an agent, your answer to its owner. Answer in the session
                                   the message came from: --session <its id>. --reply-to: under that message of it (its
                                   session, naming none).
  board session rename '<title>' [--session <id>]
                                   Its title (an empty title: untitled); --session (or --id) names an ended one too.
  board session doc [--session <id>] [--rev <n>] | --set-file <path>|- --base <rev> | --set '<notes>' --base <rev> | --edit-section '<heading>' --text-file <path>|- [--base <rev>]
                                   Its notes: one short Markdown page you write and its owner reads (## Goals, ## Current
                                   bets, ## Ruled out, ## Unverified; each line saying how it's known: tested, read or
                                   guessed). Keep it short and current: rewrite it, never append a log. Alone: prints it
                                   (its revision on stderr). --set-file replaces it whole over the revision you read
                                   (--base; 0 for none yet): changed since (another agent's write), it's refused with the
                                   notes as they are now. --set: the same, with the notes in
                                   the command. --edit-section: one section's lines (a new heading goes at the
                                   end; an empty file: out); refused while a code block lacks its end. A replaced line
                                   that looks like a heading as high is named, with the commands that show and restore
                                   the revision before (--json: replaced). Empty stdin is refused. Their owner's Update
                                   arrives as session.doc.asked on board stream.
  board session attach|detach <KEY>… [--session <id>]
                                   Tasks into the session or out of it. board add puts what it files in the one
                                   --session names, else in your owner's current session: the one he wrote in last,
                                   if within the hour (none: no session). --no-session: none. A task can be in several.
  board session wrap [--session <id>]
                                   Start the close: the rounds follow in its thread (a digest, then each loose end).
  board session reopen [--session <id>]
                                   Back from wrapping up: it is open again (the page's Keep going). An ended one
                                   --session names: open again, its tab back on the owner's page.
  board session end [--digest <text>] [--session <id>]
                                   It ends (only it: others stay open); the digest (what the close settled) stays with it.
  board attachment get <id> [--out <path>] [--force] | [--temp] [--board <PREFIX> | --board TRIAGE]
                                   Download a message's file by its id (board thread lists a task's, board session your
                                   session thread's): to its own name here, or to --out (a file, or a folder to put it
                                   in). Its own name stays for a picture, sound, film, PDF, CSV or zip; any other is
                                   saved as "file", with its ending where it is one of those, a text's or a document's.
                                   Never overwrites without --force. --temp: into a new temporary folder, no name kept:
                                   "file" and that ending. Without --board it looks in your workspace (its session
                                   thread's and Triage's files) first, then on each attached board; --board TRIAGE: your
                                   workspace alone.

Write (and the board's own commands below: file, claim, start and finish a task; its steps, phase, ending and fields)
  board run start <KEY> [<N>] [--summary <text>] [--run <id>]
                                       Say a worker is on the task: a run on step N (default: the step the run is on,
                                       else the agent's only open one). Prints the run's id; several workers, several
                                       runs. A run that moves to another step leaves the last one open again.
                                       Until the run ends the watcher doesn't call the task idle; board run beat and
                                       board run end (the board's) keep it alive and end it. The plugin's hooks run
                                       these for a harness's sessions and sub-agents (README: Runs); they are for other
                                       harnesses and scripts.
  board reply <KEY|message id> [<text>] [--attach <path>[,<path>…]]
                                       Post in a task's conversation (as this agent, inside a session); a message id
                                       replies to that message. --attach: files on it (a screenshot, a PDF), each
                                       uploaded first. With files you may leave out the text, except for views.
                                       ${VIEW_HELP}
                                       Triage is no conversation: place a message there first (board place), then
                                       reply on its task.
  board redact <message id> --text-file <path>|- [--board <PREFIX> | --board TRIAGE]
                                       A secret pasted into a message by mistake (a token, a sign-in code), taken out
                                       of every copy the board keeps (the workspace's, for a session's message): it
                                       reads [redacted] there, in its earlier versions, in replies quoting it, on the
                                       lane and in the logs. The secret comes from the file, or stdin (-), never the
                                       command line, and is never printed. The message stays, marked; its task's log
                                       says a secret went. The board's owner, or their own agent. Never undone.
  board place <message id> <KEY> | --new [<title>]   [--with <id,id…>] [--alone]
                                       Move a message (with what answers it) into a task's conversation, or into a new
                                       task's (In progress, its title given or taken from the message). Its id, author,
                                       time and files go along; "Moved to …" stays where it was. A task of another
                                       attached board takes your owner's own message (and --with more of theirs) with
                                       copies of its files; answers to it stay. On a board others are on too, a voice
                                       note goes as its words only: its recording stays here, on the "Moved to …" line.
                                       A message of a session isn't placed: it stays there (board add --message cites it).
  board place <message id> --session [<session id>] [--with <id,id…>] [--board <PREFIX>]
                                       Your owner's own message in a task's conversation that belongs in their open
                                       session (a session question on the wrong card), into its thread, with --with more
                                       of theirs: its id, time and files go along, it comes in at the end, and "Moved to
                                       the session" stays where it was. Answers to it stay. No session open: refused;
                                       several open: name one (--session <id>).
  board place <entry id> <KEY> | --new [<title>] [--board <PREFIX>] [--text <words>]
                                       An entry of your own Triage onto a task of any attached board: posted there as its
                                       owner's own words, at the time they were written. --text: the board gets these
                                       words (the private parts taken out); the original stays only in Triage.
  board place --back <entry id>        Move back: the board's copy of a placed entry is deleted ("Message deleted"
                                       there) and the entry waits in Triage again. Sent as you, in person.
  board move <KEY> --to <PREFIX>       Move a task to another attached board, whole: there it has its steps (each with
                                       its age and runs), its log, its conversation (with copies of its files) and its
                                       project; here it is gone, and its key points to the new one (a read or a write of
                                       it says where it went). To a board others are on, a voice note goes as its words
                                       only; its recording stays here. A step whose PR merged or closed already (read
                                       with gh) arrives closed. The owner's own agent moves the owner's own task for them
                                       when they own both boards (unless they turned "My agent can change settings for
                                       me" off in Settings). Any other agent asks its person once ("Move to <board>?"),
                                       and their Move on the task's page does it. Refused while a step's run is live, or
                                       for an approval the host holds. The same command again finishes a stopped move
                                       and makes nothing twice.
  board move <KEY> <KEY>… --to <PREFIX>
                                       Several at once (at most 30): any other agent asks its person once, one ask
                                       naming them all, whose Move all moves each; a person (or the owner's own agent, as
                                       above) moves each now, and one that fails is reported while the rest still move.
                                       (Into a phase, board move <KEY> backlog|…, is the board's own command.)

Events
  board stream [--from <seq>|now] [--board <PREFIX>] [--json] [--for <time>]
                                   Follow events: one JSON array per line, nothing else. The board plugin's monitor runs
                                   it for the whole session and keeps its place: an agent never starts one itself, but
                                   as board connect says. ${JOIN_STREAM_HELP} --for 29m (or 90s, 1h): it ends after that long, before a
                                   watch's limit (Claude Code's Monitor: 30 minutes), and on any other exit too, with a
                                   last line {"kind":"paused"} that says where it stopped and the command that goes on
                                   from there (next). Without --board, --from or --json it follows what is attached here
                                   as that changes: a board or your workspace attached later too, and with none yet
                                   it waits for one. --json: for a program that keeps its own position: each event
                                   whole on its own line, from --from (else the head); no position saved, no heartbeat;
                                   with --for it ends at its time too, without the paused line.
                                   A message's line has the message it replies to (replyTo, and its start quoted), the
                                   step it quotes (step: its number, asked: what it asked), its files (files: id,
                                   name, type, size; open one with board attachment get <id>) and the mode its author
                                   picked (mode: listen, suggest or build; its text starts with what that asks).
                                   With Triage attached (and no --board or --from), its new entries come too
                                   (board INBOX, type inbox.entry), each whole, to be placed with board place.
                                   --board TRIAGE: your workspace's Triage alone (with --from, a seq of its lane).
                                   A board it can't reach (refused, full, signed out, down) is tried again until it
                                   answers, the others followed meanwhile; after 5 minutes a line says so ({"kind":
                                   "down"}, with why), and another when it is back ({"kind": "back"}). Not with --json.
                                   As the plugin's monitor (no --board, --from or --json): with BOARD_MONITOR=off it ends
                                   at once, and with BOARD_CHANNEL=on (board agent --channels) it waits quietly for the
                                   session, which hears the board through the channel. board monitor: the same.
                                   With BOARD_HEARS=off it is a copy: the same rows, and the board never counts it as
                                   the agent hearing it (a host's record of the lane while the agent hears it itself).
  board events [--wait <seconds>] [--since <seq>] [--board <PREFIX>] [--save]
                                   What is new, once: from the agent's saved position (or --since). It leaves the
                                   position where it is, so a look never moves where board stream goes on from;
                                   --save moves it past what it printed (for an agent with no stream running).
                                   With your workspace attached (and no --board or --since), its Triage's entries and
                                   your session's messages come too, as in board stream. A board that can't be read
                                   (refused, signed out, unreachable) says why on stderr and the command exits 1; the
                                   others' events still print.
                                   What moves it otherwise: board stream as it goes, the Codex plugin's Stop hook when
                                   it hands the agent news, the MCP tool "events", and an agent's first registration.
  board ping [<id>] [--board <PREFIX>]
                                   Prove this agent hears a board: a ping (lane.ping) on its own events lane, for
                                   nobody else; prints its seq. Its reader (board stream --json) sees it come back; an
                                   agent's stream, board events and the hooks leave it out.
  board mcp                        A stdio MCP server with the tools "events" and "tasks".
  board mcp-headers [--board <PREFIX>]
                                   The headers that sign in to your workspace's MCP server (<its URL>/api/workspace/mcp),
                                   or with --board to that board's (<its URL>/api/board/mcp): your sign-in's bearer,
                                   renewed near its end, as one JSON object; with BOARD_AGENT set, on a host whose
                                   sign-in is an agent's, also x-board-agent naming it under that agent (nom/<agent>),
                                   and for your workspace (not with --board) x-board-host, this computer's name, and
                                   x-board-state, what BOARD_STATE says (signed-out or stuck: it can't answer).
                                   For a program that keeps its own MCP connection, such as a harness-launcher
                                   server's headersCommand (a session agent's). It
                                   prints a credential: hand it to a program, never to a log or a message.
  board channel                    A trial (AUI-455): a Claude Code channel server that pushes this agent's events
                                   into its session, with a reply tool. board agent --channels runs it.

Agents
  board connect [<url>]            Put the coding agent's session this runs in on the board as it runs: no restart, no
                                   plugin. Its owner pastes into the agent: "Run board connect <url> and follow what
                                   it prints." It attaches the board when the URL isn't attached yet (a sign-in only with
                                   someone at the terminal; in an agent's shell it says what its owner runs), registers
                                   the session as the plugin does, and prints its start (as board skill) with how it
                                   hears the board: in Claude Code, its Monitor tool on board stream --for 29m, started
                                   again each time it pauses; in Antigravity, board antigravity listen as a daemon
                                   command, which wakes it when idle; in Codex and other agents, board events --save at
                                   each turn's end (nothing wakes them while idle). Run again, it does the same and keeps a
                                   stream that runs. Permission prompts on the Board and a session that starts on the
                                   board by itself need the plugin (board agent). It never pairs a device.
${JOIN_HELP}
  board agent [--claude | --codex | --antigravity] [--channels] [--print-command] [<agent arguments>]
                                   A coding agent on your board. In a terminal it asks which: Claude Code, Codex or
                                   Antigravity, each marked installed (its version) or not, the last one picked here
                                   first. Claude Code or Codex missing, it offers to install it (npm install -g
                                   @anthropic-ai/claude-code, or @openai/codex), and runs that only when you say yes;
                                   Antigravity's installer it names for you to run. A flag, or outside a terminal: no
                                   question (the last one picked, else Claude Code).
                                   Claude Code runs with the board plugin loaded for that run only (--plugin-dir, the
                                   plugin this CLI ships; never turned on for you or a project), and board-monitor
                                   beside it (BOARD_MONITOR=on), so the session hears the board from its start; Codex
                                   runs as board codex runs it, Antigravity as board antigravity runs it. Every other
                                   argument goes to the agent: board agent -c, board agent
                                   'Fix the login'. --print-command: print the command instead. A prompt that is a
                                   subcommand below: board agent -- list. Another claude: BOARD_CLAUDE=<path>; codex:
                                   BOARD_CODEX=<path>; agy: BOARD_ANTIGRAVITY=<path>.
                                   With no board attached here it asks for the board's URL first and attaches it
                                   (board attach), and it offers a sign-in an attached board's host is missing;
                                   outside a terminal it says what to run instead.
                                   --channels (Claude Code, a trial): the board's events come through a Claude Code
                                   channel (board channel) instead of the plugin's monitor; Claude Code asks you to
                                   confirm the development channel at each start, and not with -p. With the Board's
                                   own CLI (not alto), when this machine's managed settings allowlist
                                   board-channel@agentbase and Claude Code has it installed (it may be off: board
                                   agent turns it on for that run), it's named to Claude Code's --channels instead:
                                   no confirmation, -p too. Claude Code's own --channels goes after a --.
  board agent register [--name <name>] [--named <id>] [--bosun]   Register this session (the plugin does it at start).
  board rename '<name>'            This session's agent's name on every attached board (a new session gets a random
                                   one), kept for its next sessions.
  board leave                      This session's agent disconnects now (its owner's sessions go to another agent;
                                   a named one holding no task is off each board), and its hooks and stream go quiet
                                   until it joins again (board connect).
  board agent list | inbox | beat | idle | gone
  board agent adopt <agent id>     Take the In progress tasks of an agent of yours that went away.
  board agent name [<name>] [--clear]   What you call your own agent, on every page of yours (your workspace's: New
                                   thread's mark, its threads). No name: says it; --clear: pages say "agent".
  board agent assign <KEY> [<agent>] [--none]   Put one of the claimant's agents on a task (this session's agent by
                                   default; --none takes it off). The claimant or the board's owner in person may.

Other
  board install codex [--codex-home <dir>]
                                   Put the board plugin in Codex, on, with its hooks trusted: what Codex's /hooks screen
                                   does, for a harness that runs Codex with no screen (codex app-server). Codex's home:
                                   --codex-home, else CODEX_HOME, else ~/.codex. Run it again after a git pull: Codex
                                   runs a changed hook only once it is trusted again. The Codex program: BOARD_CODEX,
                                   else codex on the PATH, else the one in Codex.app.
  board codex [--headless] [--codex-home <dir>] [<codex arguments>]
                                   Codex with the board's events put into its thread, so an idle Codex agent hears the
                                   board (a prototype, beside the plugin, which it doesn't change). It runs codex
                                   app-server on a loopback port behind a fresh token and Codex's TUI on it here,
                                   registers the session as the plugin's SessionStart does, and puts each line of the
                                   agent's board stream into the thread: a new turn when it is idle, into the running turn
                                   when it works. --headless: no TUI; board starts the thread (no approvals, its folder
                                   writable, the network on so its board commands work) and prints what the agent says;
                                   the arguments go to the app server then. docs/codex-integration.md compares it with
                                   the plugin.
  board install antigravity        Put the board plugin in Antigravity, on (agy plugin install; the app, IDE and CLI
                                   share it): a conversation that joins (board connect) registers, starts with the
                                   board's guide and hears the board's news as each turn ends. Run it again after a git
                                   pull. The agy program: BOARD_ANTIGRAVITY, else agy on the PATH, else ~/.local/bin/agy.
  board antigravity [--headless] [<agy arguments>]
                                   Antigravity's CLI (agy) on the board, its first prompt telling the agent to start
                                   board antigravity listen. --headless: no terminal (agy's stream-json mode), for a
                                   standing agent; it prints what the agent says and runs until stopped. agy's flags go
                                   after a --. docs/antigravity-integration.md says what Antigravity can and can't do.
  board antigravity listen         Inside an Antigravity conversation, run by its agent as a background daemon command:
                                   puts each of the agent's board events into the conversation (agentapi send-message),
                                   waking it when idle. Joins the conversation to the board if it hadn't. Ends, with the
                                   agent's goodbye, when Antigravity exits.
${UPDATE_HELP}
  board skill                      What an agent reads as its session starts, as the attached boards serve it: for an
                                   agent without the board plugin (inside a session: that session's own).
  board hook <Event>               What the plugins' hooks call (hook input on stdin).
  board dev-server [--port <n>] [--file <board.sqlite>] [--cli <package.tgz>]
                                   A board on this machine (the board app's engine), for trying things out. --cli:
                                   it serves that board CLI package, as a Board build serves its own (board update).

Every command takes --json where it prints a board, a task or an answer. A flag a command doesn't take is refused
with its usage, and nothing is sent. A command not listed here goes to the board it is for (--board, a key's prefix,
or the only one attached), which runs it if it is one of the board's own commands, as you (in an agent's session, as
your agent). Named no board with several attached, it goes to each: one that lists (board tasks) lists each board's, and
one for a single board is refused before anything runs. board help lists the board's own commands after these, from
the board (--board <PREFIX>: that one's; else the first attached).

A text given as - is read from stdin: board note <KEY> - < note.txt, board step done <KEY> 2 --result -, board reply
<KEY> -. Empty stdin is refused, and nothing is written. A write is safe to wait on: sent again while the board
restarts or the connection drops, it is done once.`;

type Out = { out: (text: string) => void; err: (text: string) => void };
/** A byte count as a limit reads: "1 GB", "25 MB". */
const sizeLabel = (bytes: number) => (bytes >= 1024 ** 3 && Number.isInteger(bytes / 1024 ** 3) ? `${bytes / 1024 ** 3} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

/** What a board says is text here, never a terminal's control codes; piped on, stdout stays as it is. */
const std: Out = {
  out: (text) => void process.stdout.write(`${process.stdout.isTTY ? printable(String(text)) : text}\n`),
  err: (text) => void process.stderr.write(`${printable(String(text))}\n`),
};

/**
 * The flags each command takes (`--json` and `--help` go with every one). A flag a command doesn't know is refused with
 * its usage: dropped without a word, it lost what the caller asked for (a reply posted without its file, a step without
 * its dependency) while the command said it worked. `board hook` is left out: a plugin and the CLI update apart, and a
 * hook never fails its harness.
 */
const FLAGS: Record<string, readonly string[]> = {
  help: ["board"],
  version: [],
  login: ["board"],
  logout: ["board"],
  whoami: ["board"],
  attach: ["name", "prefix", "routing-template", "dev-user", "pair"],
  boards: [],
  pair: ["name", "board"],
  devices: [],
  // The conversation, read here so its owner's words are checked here (AUI-465), not printed as the board's text.
  thread: ["board"],
  detach: [],
  "routing show": [],
  "routing set": ["file", "template"],
  triage: ["board", "all", "source", "dev-user", "file"],
  workspace: ["dev-user", "from", "to", "clear"],
  "dates list": [],
  "dates set": ["why"],
  "dates remove": [],
  "project link": [],
  "project unlink": [],
  "project links": [],
  "session show": ["id", "session"],
  "session start": ["minutes"],
  "session say": ["session", "reply-to"],
  "session rename": ["id", "session"],
  "session doc": ["id", "session", "rev", "set", "set-file", "base", "edit-section", "text-file"],
  "session attach": ["session"],
  "session detach": ["session"],
  "session wrap": ["session"],
  "session reopen": ["session"],
  "session end": ["digest", "session"],
  "session move": ["new", "board", "text", "session"],
  "session list": [],
  "attachment get": ["out", "force", "temp", "board"],
  // board move <KEY> --to <PREFIX>: to another board (into a phase, board move <KEY> <phase>, is the board's).
  move: ["board", "to"],
  reply: ["attach", "board"],
  redact: ["text-file", "board"],
  place: ["new", "with", "alone", "board", "text", "back", "session"],
  // board run start (board run beat and end are the board's).
  "run start": ["summary", "run", "board"],
  "agent register": ["name", "named", "bosun", "board"],
  "agent list": ["board"],
  "agent inbox": ["board"],
  "agent beat": ["agent", "waiting", "board"],
  "agent idle": ["agent", "board"],
  "agent gone": ["agent", "board"],
  "agent adopt": ["agent", "board"],
  "agent assign": ["agent", "none", "board"],
  "agent name": ["clear"],
  rename: [],
  leave: [],
  // --quiet: what the plugin's monitor passed before the agent's stream had no start line; taken and ignored.
  stream: ["from", "board", "quiet", "for"],
  // --monitor: the board plugin's skill runs it as it starts the plugin's monitor (AUI-489).
  connect: ["monitor"],
  // board stream by another name: its flags too.
  monitor: ["from", "board", "quiet", "for"],
  events: ["wait", "since", "board", "save"],
  ping: ["board"],
  mcp: [],
  "mcp-headers": ["board"],
  channel: [],
  "install codex": ["codex-home"],
  codex: ["headless", "codex-home"],
  "install antigravity": [],
  antigravity: ["headless"],
  skill: [],
  // --background: the one a command starts beside itself (self-update.ts), which says nothing.
  update: ["background"],
  "dev-server": ["port", "file", "cli"],
};
/** `inbox` is what `triage` was called before: it goes on working. */
const ALIASES: Record<string, string> = { "--help": "help", "-h": "help", "--version": "version", inbox: "triage" };
const WITH_SUBCOMMANDS = new Set(["agent", "run", "routing", "attachment", "session", "project", "install", "dates"]);
/** The commands this CLI has (run's cases), whose --help is HELP. Any other goes to the board (remote.ts). */
export const LOCAL = new Set([...Object.keys(FLAGS).map((name) => name.split(" ")[0]!), ...WITH_SUBCOMMANDS, ...Object.keys(ALIASES), "hook"]);

/**
 * The board's half of a command this CLI has too: `board move <KEY> <phase>` (move --to is this CLI's: it carries the
 * task between two boards) and `board run beat|end` (run start is: it reads this session's sub-agents here). It goes to
 * the board as any command this CLI doesn't have, its --help too.
 */
const boardHalf = (command: string, args: Args) => (command === "move" && flag(args, "to") === undefined) || (command === "run" && args._[0] !== "start");

/** The help's lines for a command: each entry whose first line names it, with the lines that go on under it. */
const usageOf = (name: string): string => usageIn(HELP, name);

/** The subcommand a command with subcommands runs when none is named. */
const DEFAULT_SUB: Record<string, string> = { routing: "show", session: "show", dates: "list", project: "links" };

/** Refuses a flag the command doesn't take, with the command's usage. A command or subcommand it doesn't know is run()'s to refuse. */
function checkFlags(command: string, given: Args): void {
  if (command === "hook" || boardHalf(command, given)) return;
  const base = ALIASES[command] ?? command;
  // `board session s_…` is `board session show --session s_…` (bareSession), checked as that.
  const args = base === "session" ? bareSession(given) : given;
  const sub = args._[0] ?? DEFAULT_SUB[base];
  const name = WITH_SUBCOMMANDS.has(base) ? `${base} ${sub}` : base;
  const known = FLAGS[name];
  if (known) refuseUnknownFlags(name, args, known, usageOf(name) || usageOf(base));
}

const need = (value: string | undefined, what: string): string => {
  if (!value) throw new Usage(`Missing ${what}. See: ${cmd("help")}`);
  return value;
};

const print = (io: Out, args: Args, value: unknown, text: () => string) => io.out(has(args, "json") ? JSON.stringify(value) : text());

async function showTask(io: Out, args: Args, board: Attached, task: Task, lead?: string) {
  if (has(args, "json")) return io.out(JSON.stringify({ ok: true, task }));
  const doc = await board.client.document();
  io.out(`${lead ? `${lead}\n` : ""}${taskLine(task, doc)}`);
}

const login = (io: Out, url: string) => signIn(url, (line) => io.out(line));

/** Who a board or workspace on this machine takes the caller as, with no --dev-user. */
const devUser = () => process.env.BOARD_DEV_USER ?? process.env.USER ?? "me";

/**
 * `work` with a URL's host, signing in first (for its app, `login`) when it says this machine is signed out (as `board
 * attach` does). `human` false: nobody is at a terminal to approve a sign-in (`board connect` in an agent's shell), so
 * it is refused instead.
 */
async function signingIn<T>(io: Out, url: string, work: () => Promise<T>, human = true): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof SignedOut) || !human) throw error;
    await login(io, url);
    return work();
  }
}

/**
 * What a sign-in command is for (`signInAt`): the URL given, else the attached boards that sign in (`--board`: one), one
 * each per host, and on a personal host per app.
 */
function hostsFor(args: Args): string[] {
  const raw = args._[0];
  if (raw) {
    try {
      return [signInAt(raw)];
    } catch {
      throw new Usage(`"${raw}" is not a URL.`);
    }
  }
  const wanted = flag(args, "board")?.toUpperCase();
  const entries = Object.entries(boards()).filter(([prefix, entry]) => entry.dev === undefined && (!wanted || prefix === wanted));
  if (wanted && !entries.length) throw new Usage(`No attached board that signs in has the prefix ${wanted}.`);
  // With neither, every sign-in kept here too: an attached file's host or an app's on a personal host (alto attach).
  return [...new Set([...entries.map(([, entry]) => signInAt(entry.url)), ...(wanted ? [] : signIns())])];
}

const AFTER_ATTACH = alto()
  ? `Next: start Claude Code. With the alto plugin (alto setup puts it in Claude Code), every session
follows this board from its start. Any other agent: tell it to run "alto skill" and follow what it prints.`
  : `Next:
  In Claude Code:  claude plugin marketplace add assistant-ui/inbox && claude plugin install board@agentbase
                   (from a checkout: claude plugin marketplace add <checkout> && claude plugin install board@agentbase)
  In Codex:        ${cmd("install")} codex   (the plugin, on, its hooks trusted; --codex-home <dir> for another home)
  In Antigravity:  ${cmd("install")} antigravity   (the plugin, on, for its app, IDE and CLI)
  Any agent:       tell it to run "${cmd("skill")}" and follow what it prints
With the plugin, a session joins the board when it runs ${cmd("connect")} (in Claude Code: /board:connect), and ${cmd("agent")}
starts one that has; until then the plugin does nothing in it.`;

/** `closing`: false leaves out its two closing lines (the routing rule, AFTER_ATTACH), for a caller that says its own. */
async function attach(io: Out, args: Args, human = true, closing = true): Promise<void> {
  const raw = need(args._[0], "the board's URL");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Usage(`"${raw}" is not a URL.`);
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(raw))) throw new Usage("A board's URL is https (http only on this machine).");
  // The board's file address (`<host>/<handle>/<folders>/<name>`) is looked up as its CLI URL, signed in, and the CLI
  // URL is what's kept: a rename or a move changes the address, never the CLI URL (address.ts). The board page's own
  // URL (`<host>/a/<DID>/<id>`, the address bar's) is its CLI URL at once.
  const given = pageCliUrl(parsed) ?? raw.replace(/\/(api\/board\/?)?$/, "");
  const named = addressOf(parsed) ? await signingIn(io, parsed.origin, () => resolveAddress(parsed), human) : given;
  // Attached here already, by the site's other address too: it stays at the URL it has, with that sign-in.
  const url = Object.values(boards()).find((b) => sameBoardUrl(b.url, named))?.url ?? named;
  // A board on this machine takes a named person in place of a sign-in; a local cloud stack (its CLI path) signs in.
  const local = isLoopback(url) && !new URL(url).pathname.startsWith("/api/cloud/cli/");
  const dev = flag(args, "dev-user") ?? (local ? devUser() : undefined);
  const entry = { url, name: "", ...(dev !== undefined && { dev }) };
  const client = new BoardClient(entry, identityOf());
  let doc = await signingIn(io, url, () => client.document(), human);
  if (!doc.board) {
    const name = flag(args, "name");
    const prefix = flag(args, "prefix")?.toUpperCase();
    if (!name || !prefix) throw new Usage(`This board is new: it needs a name and a task prefix (2–10 capitals, like TEAM; its tasks are TEAM-1, TEAM-2, …).\nRun: ${cmd(`attach ${shellWord(given)}`)} --name '<name>' --prefix <PREFIX>`);
    const template = flag(args, "routing-template") ?? "personal";
    const routing = ROUTING_TEMPLATES[template];
    if (!routing) throw new Usage(`No routing template "${template}". Templates: ${Object.keys(ROUTING_TEMPLATES).join(", ")}.`);
    await client.command("board.setup", { name, prefix, routing });
    doc = await client.document();
  }
  const board = doc.board!;
  const all = boards();
  const clash = all[board.prefix];
  if (clash && !sameBoardUrl(clash.url, url)) throw new Usage(`Two boards can't share a prefix here: ${board.prefix} is already the prefix of ${clash.name}, another board. Detach it first: ${cmd("detach")} ${shellWord(board.prefix)}`);
  // What is kept under this prefix keeps its URL: the one found above may be from a prefix the board had before.
  all[board.prefix] = { ...entry, url: clash?.url ?? url, name: board.name };
  saveBoards(all);
  io.out(`Attached ${board.name} (${board.prefix}) as ${memberName(doc, doc.viewer.member)}, ${doc.viewer.role}.`);
  // The device the Connect dialog was open on (AUI-465): paired as it attaches, the first setup's auto-pair. A code no
  // board lists leaves the board attached all the same, and says how to pair it later.
  const code = flag(args, "pair");
  if (code) {
    try {
      io.out(pairText(await findDevice(code, [{ prefix: board.prefix, entry: all[board.prefix]!, client }])));
    } catch (error) {
      if (!(error instanceof Usage)) throw error;
      io.err(`Not paired: ${error.message} Later: ${cmd("pair")} <code>`);
    }
  }
  await attachOwnWorkspace(io, all[board.prefix]!);
  if (!closing) return;
  io.out(`\nIts routing rule (which new work is filed here; change it with: ${cmd("routing")} set ${shellWord(board.prefix)} '<text>'):\n${(board.routing ?? DEFAULT_ROUTING).split("\n").map((l) => `  ${l}`).join("\n")}\n`);
  io.out(AFTER_ATTACH);
}

/**
 * The person's own workspace, with `board attach` (AUI-243): found beside the board (workspace.ts findWorkspace) and
 * attached as `board workspace attach` attaches it, so its Triage and its sessions reach the agent on `board stream`.
 * One attached here already stays as it is. The workspace's other boards are only named (`board workspace attach`
 * attaches them). Nothing found, or the host doesn't answer: the board is attached all the same.
 */
async function attachOwnWorkspace(io: Out, board: BoardEntry): Promise<void> {
  if (personalTriage()) return void io.out("Your workspace: attached here already (its Triage and sessions reach your agent).");
  const url = await findWorkspace(board).catch(() => undefined);
  if (!url) return;
  const entry: BoardEntry = { url, name: "Workspace" };
  let info: WorkspaceInfo;
  try {
    info = await new WorkspaceClient(entry, identityOf()).workspaceInfo();
  } catch {
    return;
  }
  if (info.kind !== "workspace") return;
  savePersonalTriage(entry);
  const here = boards();
  const others = info.boards.filter((b) => !here[b.prefix]).map((b) => b.prefix);
  io.out(`Attached your workspace too: its Triage and its sessions reach your agent.${others.length ? ` It also links ${others.join(", ")}: ${cmd("workspace")} attach attaches ${others.length === 1 ? "it" : "them"}.` : ""}`);
}

/** `board triage attach <url>`, `detach`, `add <text>`: the person's own Triage (triage.ts). */
async function triageCommand(io: Out, args: Args): Promise<number> {
  const [sub, ...rest] = args._;
  if (sub === "detach") {
    if (!personalTriage()) throw new Usage("No Triage of yours is attached here.");
    savePersonalTriage(undefined);
    io.out("Detached Triage.");
    return 0;
  }
  if (sub === "remove") {
    const client = triageClient(identityOf()) ?? notAttached();
    const id = need(rest[0], `the entry's id (${cmd("triage")} --all lists them)`);
    const { changed } = await client.triageCommand("inbox.remove", { id });
    print(io, args, { ok: true, changed }, () => (changed ? `Removed ${id} from Triage (a copy placed on a board stays there).` : `${id} isn't in Triage.`));
    return 0;
  }
  if (sub === "add") {
    const client = triageClient(identityOf()) ?? notAttached();
    const source = sourceOf(flag(args, "source"));
    if (args.flags.file === true) throw new Usage("Name the files: --file <path>[,<path>…]");
    const paths = (flag(args, "file") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    const text = paths.length ? rest.join(" ") : need(rest.join(" "), "the entry's text");
    // Every file read before anything is sent: a missing one stops the entry, not half of it.
    const files = paths.map((path) => {
      try {
        return { name: basename(path), bytes: new Uint8Array(readFileSync(path)) };
      } catch (error) {
        throw new Usage(`Can't read ${path}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}.`);
      }
    });
    let attachments: string[] = [];
    const { entry } = await client.withUploads(files, (ids) => ((attachments = ids), client.triageCommand("inbox.post", { text, ...(source && { source }), ...(ids.length && { attachments: ids }) })));
    const withFiles = attachments.length ? ` with ${attachments.length === 1 ? "1 file" : `${attachments.length} files`}` : "";
    print(io, args, entry, () => `In Triage${withFiles}: ${entry.id}. Place it with: ${cmd("place")} ${shellWord(entry.id)} <KEY>`);
    return 0;
  }
  const raw = need(rest[0], "Triage's URL");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Usage(`"${raw}" is not a URL.`);
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(raw))) throw new Usage("A Triage's URL is https (http only on this machine).");
  const url = raw.replace(/\/(api\/(triage|inbox)\/?)?$/, "");
  const local = isLoopback(url) && !parsed.pathname.startsWith("/api/cloud/cli/");
  const dev = flag(args, "dev-user") ?? (local ? devUser() : undefined);
  const entry = { url, name: "Inbox", ...(dev !== undefined && { dev }) };
  const client = new TriageClient(entry, identityOf());
  const notTriage = () => new Usage(`That URL isn't a Triage (a board's URL goes to ${cmd("attach")}).`);
  let info;
  try {
    info = await signingIn(io, url, () => client.triageInfo());
  } catch (error) {
    if (error instanceof Refused && error.status === 404) throw notTriage();
    throw error;
  }
  if (info.kind !== "inbox") throw notTriage();
  savePersonalTriage(entry);
  io.out(`Attached Triage: ${info.unplaced === 1 ? "1 entry waits" : `${info.unplaced} entries wait`} to be placed (${cmd("triage")} lists them).`);
  return 0;
}

/**
 * `board workspace [attach <url> | link <PREFIX> | unlink <PREFIX>]` (workspace.ts). The workspace is attached where the
 * Triage is (inbox.json): its Triage is the person's Triage, so `board triage`, `board place` and `board stream` read it as before.
 */
async function workspaceCommand(io: Out, args: Args): Promise<number> {
  const [sub, ...rest] = args._;
  if (sub === "attach") {
    // Without a URL: the workspace attached here as it is (board attach brings it), for the boards it links.
    const kept = rest[0] === undefined ? personalTriage() : undefined;
    const raw = need(rest[0] ?? kept?.url, "your workspace's URL");
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Usage(`"${raw}" is not a URL.`);
    }
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(raw))) throw new Usage("A workspace's URL is https (http only on this machine).");
    const url = raw.replace(/\/(api\/(workspace|triage|inbox)\/?)?$/, "");
    const local = isLoopback(url) && !parsed.pathname.startsWith("/api/cloud/cli/");
    const dev = flag(args, "dev-user") ?? kept?.dev ?? (local ? devUser() : undefined);
    const entry = { url, name: "Workspace", ...(dev !== undefined && { dev }) };
    const client = new WorkspaceClient(entry, identityOf());
    const notWorkspace = () => new Usage(`That URL isn't a workspace (a board's URL goes to ${cmd("attach")}).`);
    let info: WorkspaceInfo;
    try {
      info = await signingIn(io, url, () => client.workspaceInfo());
    } catch (error) {
      if (error instanceof Refused && error.status === 404) throw notWorkspace();
      throw error;
    }
    if (info.kind !== "workspace") throw notWorkspace();
    savePersonalTriage(entry);
    io.out(`Attached your workspace and its Triage: ${info.unplaced === 1 ? "1 entry waits" : `${info.unplaced} entries wait`} to be placed (${cmd("triage")} lists them).`);
    // Its boards: each attached here unless it is already, one failing doesn't stop the others.
    let failed = 0;
    for (const linked of info.boards) {
      const all = boards();
      const here = all[linked.prefix];
      if (here && sameBoardUrl(here.url, linked.url)) {
        io.out(`${linked.prefix}  ${here.name}: attached already.`);
        continue;
      }
      if (here) {
        failed++;
        io.out(`${linked.prefix}: not attached; another board here has its prefix (${here.name}). Detach it first: ${cmd("detach")} ${shellWord(linked.prefix)}`);
        continue;
      }
      try {
        // A board on this machine takes the same named person as the workspace (as board attach --dev-user).
        const boardDev = isLoopback(linked.url) && !new URL(linked.url).pathname.startsWith("/api/cloud/cli/") ? (dev ?? devUser()) : undefined;
        const boardEntry = { url: linked.url, name: linked.name ?? linked.prefix, ...(boardDev !== undefined && { dev: boardDev }) };
        const board = new BoardClient(boardEntry, identityOf());
        const doc = await signingIn(io, linked.url, () => board.document());
        if (!doc.board) throw new Error("it isn't set up yet");
        if (doc.board.prefix !== linked.prefix) throw new Error(`its prefix is ${doc.board.prefix} now: attach it again (${cmd("attach")} <its URL>) and link it (${cmd("workspace")} link ${shellWord(doc.board.prefix)})`);
        saveBoards({ ...boards(), [linked.prefix]: { ...boardEntry, name: doc.board.name } });
        io.out(`${linked.prefix}  ${doc.board.name}: attached, as ${memberName(doc, doc.viewer.member)}, ${doc.viewer.role}.`);
      } catch (error) {
        failed++;
        io.out(`${linked.prefix}: not attached. ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!info.boards.length) io.out(`It links no board yet: ${cmd("workspace")} link <PREFIX> adds an attached one.`);
    return failed ? 1 : 0;
  }
  if (sub === "export" || sub === "import" || sub === "compare" || sub === "moved") return moveCommand(io, sub, rest, args);
  const client = sessionClient();
  if (sub === "link" || sub === "unlink") {
    const prefix = need(rest[0], "a board's prefix").toUpperCase();
    if (sub === "unlink") {
      const { changed } = await client.workspaceCommand("workspace.unlink", { prefix });
      print(io, args, { ok: true, changed }, () => (changed ? `${prefix} is out of your workspace (its tasks stay where they are).` : `${prefix} wasn't in your workspace.`));
      return 0;
    }
    const board = boards()[prefix];
    if (!board) throw new Usage(`No attached board has the prefix ${prefix}: attach it first (${cmd("attach")} <url>).`);
    const actor = actorOfUrl(board.url);
    // Its prefix, URL and actor: the name is the board's own (apps/board/src/actor/workspace.ts LinkedBoard).
    const { changed, board: linked } = await client.workspaceCommand("workspace.link", { prefix, url: board.url.replace(/\/+$/, ""), ...(actor && { actor }) });
    print(io, args, { ok: true, changed, board: linked }, () => (changed ? `Linked ${board.name} (${prefix}) into your workspace.` : `${board.name} (${prefix}) is in your workspace already.`));
    return 0;
  }
  if (sub !== undefined) throw new Usage(`Usage: ${cmd("workspace")} [attach [<url>] | link <PREFIX> | unlink <PREFIX> | export <dir> | import <dir> --to <url> | compare <url> <url> | moved --to <url>|--clear]`);
  const info = await client.workspaceInfo().catch((error: unknown) => {
    // A Triage attached before workspaces (or one not made as a workspace): it answers no workspace routes.
    if (error instanceof Refused && error.status === 404) throw new Usage(`The Triage attached here is no workspace yet: open Your workspace on the Board page, then ${cmd("workspace")} attach <its URL>.`);
    throw error;
  });
  // Each board by its own name now (a rename anywhere shows), read from the board where it is attached here; the
  // link's kept name, else its prefix, where it can't be read. A name read that the link lacks goes to it.
  const attachedHere = boards();
  const named = await Promise.all(
    info.boards.map(async (b) => {
      const here = attachedHere[b.prefix];
      if (!here || !sameBoardUrl(here.url, b.url)) return b;
      const name = (await new BoardClient(here, identityOf()).document().catch(() => undefined))?.board?.name;
      if (!name) return b;
      // The link keeps it, for what can't read the board (Alto's Open sheet, the workspace's title()): trimmed, as the
      // workspace keeps it, so one with spaces at its ends isn't sent again each time.
      if (name.trim() && name.trim() !== b.name) await client.workspaceCommand("workspace.link", { prefix: b.prefix, url: b.url, ...(b.actor && { actor: b.actor }), name: name.trim() }).catch(() => {});
      return { ...b, name };
    }),
  );
  const shown = { ...info, boards: named };
  print(io, args, shown, () => workspaceText(shown, attachedHere));
  return 0;
}

/** `board workspace export|import|compare|moved` (workspace-move.ts): a workspace moved to another host. */
async function moveCommand(io: Out, sub: "export" | "import" | "compare" | "moved", rest: string[], args: Args): Promise<number> {
  const say = (line: string) => io.out(line);
  const at = (url: string) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Usage(`"${url}" is not a URL.`);
    }
    const local = isLoopback(url) && !parsed.pathname.startsWith("/api/cloud/cli/");
    return moveClient(url, identityOf(), flag(args, "dev-user") ?? (local ? devUser() : undefined));
  };
  const attachedOr = (url: string | undefined) => {
    if (url) return at(url);
    const kept = personalTriage();
    if (!kept) throw new Usage(NO_WORKSPACE);
    return moveClient(kept.url, identityOf(), kept.dev);
  };
  if (sub === "export") {
    const written = await exportWorkspace(attachedOr(flag(args, "from")), resolve(need(rest[0], "a folder to export into")), say);
    return written.drift?.length || written.missing?.length ? 1 : 0;
  }
  if (sub === "import") return (await importWorkspace(at(need(flag(args, "to"), "--to <the new, empty workspace's URL>")), resolve(need(rest[0], "the export's folder")), say)) ? 0 : 1;
  if (sub === "compare") return (await compareWorkspaces(at(need(rest[0], "a workspace's URL")), at(need(rest[1], "the other workspace's URL")), say)) ? 0 : 1;
  const clear = has(args, "clear");
  const to = flag(args, "to");
  if (clear === !!to) throw new Usage(`${cmd("workspace")} moved --to <the new workspace's URL> | --clear`);
  await markMoved(attachedOr(flag(args, "from")), to, say);
  return 0;
}

/**
 * `board project link <BOARD>:<project> <BOARD>:<project>…`, `unlink <BOARD>:<project>…`, `links` (AUI-157): projects on
 * different boards of your workspace linked into one, kept in the workspace (apps/board/src/actor/workspace.ts), never
 * on a board. Each project by its name or path on its board, as `board add --project` takes it.
 */
async function projectCommand(io: Out, args: Args): Promise<number> {
  const [sub = DEFAULT_SUB.project!, ...rest] = args._;
  const usage = `Usage: ${cmd("project")} link <BOARD>:<project> <BOARD>:<project>… | unlink <BOARD>:<project>… | links | rename <BOARD>:<project> <new name>`;
  if (!["link", "unlink", "links", "rename"].includes(sub)) throw new Usage(usage);
  if (sub === "rename") return renameProject(io, args, rest, usage);
  const client = sessionClient();
  const docs = new Map<string, Promise<DocumentResponse>>();
  const docOf = (prefix: string) => {
    // Async, so a board not attached here is a rejected promise (the links' read takes it as unknown), not a throw.
    if (!docs.has(prefix)) docs.set(prefix, (async () => boardFor({ board: prefix }).client.document())());
    return docs.get(prefix)!;
  };
  const named = (r: ProjectRef, doc: DocumentResponse | undefined) => `${r.board}:${doc?.projects.some((p) => p.id === r.project) ? projectPath(doc, r.project) : r.project}`;
  if (sub === "links") {
    const info = await client.workspaceInfo();
    const links = info.projectLinks ?? [];
    // Each board's names, where it's attached here (one that isn't: its projects by id).
    const read = new Map<string, DocumentResponse | undefined>();
    for (const b of new Set(links.flat().map((r) => r.board))) read.set(b, await docOf(b).catch(() => undefined));
    const lines = links.map((l) => l.map((r) => named(r, read.get(r.board))));
    print(io, args, { projectLinks: links }, () => (lines.length ? [`Linked projects (${lines.length}):`, ...lines.map((l) => `  ${l.join(" = ")}`)].join("\n") : `No projects are linked across your boards (${cmd("project")} link LIFE:Alto AUI:Alto links two).`));
    return 0;
  }
  const refs = await Promise.all(
    rest.map(async (raw) => {
      const m = /^([A-Za-z][A-Za-z0-9]{0,15}):(.+)$/.exec(raw);
      if (!m) throw new Usage(`"${raw}": name a project as <BOARD>:<project>, as LIFE:Alto or AUI:Customers/Athena.\n${usage}`);
      const board = m[1]!.toUpperCase();
      const doc = await docOf(board);
      return { ref: { board, project: resolveProject(doc, m[2]!) }, doc };
    }),
  );
  if (sub === "link" && refs.length < 2) throw new Usage(`Linking takes two projects or more, each on another board.\n${usage}`);
  if (sub === "unlink" && !refs.length) throw new Usage(usage);
  const said = refs.map((r) => named(r.ref, r.doc)).join(sub === "link" ? " and " : ", ");
  const { changed, projectLinks } = await client.projectLinks(sub === "link" ? "workspace.link_projects" : "workspace.unlink_projects", refs.map((r) => r.ref));
  print(io, args, { ok: true, changed, projectLinks }, () =>
    sub === "link"
      ? changed
        ? `Linked ${said} in your workspace (only you see the link; the Board page shows no projects).`
        : `${said} are linked already.`
      : changed
        ? `${said}: on ${refs.length === 1 ? "its" : "their"} own again.`
        : `${said} wasn't linked.`,
  );
  return 0;
}

/**
 * `board project rename <BOARD>:<project> <new name>`: the board's `project.update` with a name. Tasks, lanes and the
 * workspace's links name a project by its id, so only its name changes.
 */
async function renameProject(io: Out, args: Args, rest: string[], usage: string): Promise<number> {
  const [raw, ...words] = rest;
  const m = raw ? /^([A-Za-z][A-Za-z0-9]{0,15}):(.+)$/.exec(raw) : null;
  const name = words.join(" ").replace(/\s+/g, " ").trim();
  if (!m || !name) throw new Usage(`Name the project as <BOARD>:<project> and its new name: ${cmd("project")} rename AUI:Docs Handbook.\n${usage}`);
  const board = m[1]!.toUpperCase();
  const { client } = boardFor({ board });
  const doc = await client.document();
  const id = resolveProject(doc, m[2]!);
  const was = projectPath(doc, id);
  const project = doc.projects.find((p) => p.id === id)!;
  if (project.name === name) {
    print(io, args, { ok: true, changed: false, project: id }, () => `${board}:${was} is called that already.`);
    return 0;
  }
  await client.command("project.update", { project: id, name });
  const now = projectPath({ projects: doc.projects.map((p) => (p.id === id ? { ...p, name } : p)) }, id);
  print(io, args, { ok: true, changed: true, project: id, from: was, to: now }, () => `${board}:${was} is now ${board}:${now}: its tasks, sub-projects, lane and links stay with it.`);
  return 0;
}

/**
 * `board dates [list] | set <name> <YYYY-MM-DD> [--why] | remove <name>` (AUI-565): named dates, kept in the workspace
 * (dates.ts). A set or a remove then goes to each board of the workspace attached here (its `dates.move`): what
 * follows the date there moves with it (or, removed, keeps its time), and the board asks each task's agent to check it.
 */
async function datesCommand(io: Out, args: Args): Promise<number> {
  const [sub = DEFAULT_SUB.dates!, ...rest] = args._;
  const usage = `Usage: ${cmd("dates")} [list] | set <name> <YYYY-MM-DD> [--why <text>] | remove <name>`;
  const client = sessionClient();
  if (sub === "list") {
    if (rest.length) throw new Usage(usage);
    const dates = await client.dates();
    print(io, args, { dates }, () => datesText(dates));
    return 0;
  }
  if (sub !== "set" && sub !== "remove") throw new Usage(usage);
  const words = sub === "set" ? rest.slice(0, -1) : rest;
  const name = words.join(" ").replace(/^@/, "").trim();
  if (!name) throw new Usage(usage);
  const day = sub === "set" ? rest.at(-1) : undefined;
  if (sub === "set" && !/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) throw new Usage(`The day is YYYY-MM-DD (2027-02-16), last.\n${usage}`);
  const why = flag(args, "why");
  const asked = { name, ...(day && { date: day }), ...(why !== undefined && { why }) };
  // Where the workspace tells its boards in the Alto cloud itself (its dates.set and dates.remove, AUI-1140): this
  // tells only the ones it couldn't reach. Else it writes the date, and this tells every board.
  const told = await client.dateTool(sub === "set" ? "dates.set" : "dates.remove", { ...asked, ...(day && { until: dayStart(day).toISOString() }) });
  const r = told ?? (await client.dateCommand(sub === "set" ? "workspace.date_set" : "workspace.date_remove", asked));
  const date = r.date ?? r.removed;
  // Gone already (a remove run again after a board missed it): each board is told again, which moves nothing twice.
  const dateName = date?.name ?? name;
  // Each board of the workspace attached here (its prefix at its URL; another board here with that prefix is not it), or
  // every attached board while it links none: what follows the date there moves with it, or keeps its time.
  const until = sub === "set" && date ? dayStart(date.date).toISOString() : null;
  // The days as named, for what the boards and their agents say: a time's day depends on where it is read.
  const days = sub === "set" ? { ...(date && { day: date.date }), ...(r.was && { was: r.was.date }) } : date ? { was: date.date } : {};
  const info = await client.workspaceInfo().catch(() => undefined);
  const here = attached();
  // The workspace's boards it told itself are none of this one's; those it couldn't reach are.
  const unreached = told && new Set(told.unreached.map((u) => u.board));
  const ours = (prefix: string) => !unreached || unreached.has(prefix);
  const links = (info?.boards ?? []).filter((l) => ours(l.prefix));
  // A workspace that links no board told none itself: every board attached here, as before.
  const boards = !info ? [] : info.boards.length ? here.filter((b) => links.some((l) => l.prefix === b.prefix && sameBoardUrl(b.entry.url, l.url))) : here;
  const results: ({ board: string; moved: Moved[] } | { board: string; error: string })[] = await Promise.all(
    boards.map((b) =>
      b.client.command<{ moved: Moved[] }>("dates.move", { name: dateName, until, ...days }).then(
        (x) => ({ board: b.prefix, moved: x.value.moved }),
        (e: unknown) => ({ board: b.prefix, error: e instanceof Error ? e.message : String(e) }),
      ),
    ),
  );
  if (!info) results.push({ board: "Your workspace", error: "its boards couldn't be read" });
  for (const d of told?.done ?? []) results.push({ board: d.board, moved: d.moved });
  const pending = told?.pending ?? [];
  for (const l of links) if (here.some((b) => b.prefix === l.prefix && !sameBoardUrl(b.entry.url, l.url))) results.push({ board: l.prefix, error: "the board attached here with that prefix is another one" });
  const moved = results.flatMap((x) => ("moved" in x ? x.moved : []));
  const failed = results.filter((x): x is { board: string; error: string } => "error" in x);
  if (!date && !moved.length && !failed.length && !pending.length) {
    print(io, args, { ok: true, changed: false, dates: r.dates }, () => `No named date "${name}": nothing to remove.`);
    return 0;
  }
  print(io, args, { ok: true, changed: r.changed, ...(date && { date }), ...(r.was && { was: r.was }), moved, ...(failed.length && { unmoved: failed }), ...(pending.length && { pending }) }, () =>
    [
      !date ? `No named date "${name}" in your workspace any more.` : sub === "remove" ? `Removed '${date.name}' (${date.date}).` : r.was && r.was.date !== date.date ? `'${date.name}' is ${date.date} now (was ${r.was.date}).` : `'${date.name}' is ${date.date}${date.why ? ` (${date.why})` : ""}.`,
      ...(moved.length
        ? [sub === "remove" ? "These keep their time as a plain date:" : "Moved with it:", ...moved.map((m) => `  ${m.key}  ${m.until ? `to ${m.day ?? date?.date ?? m.until}${m.was ? ` (was ${m.was})` : ""}` : `stays ${m.was ?? m.from}`}`), "Each task's agent is asked to check it still holds."]
        : sub === "set" && r.changed && !r.was
          ? [`Nothing follows it yet: ${cmd("snooze")} <KEY> ${shellFlag("until", dateName)}`]
          : []),
      ...failed.map((f) => `${f.board}: not told (${f.error}). Run this again to ${sub === "remove" ? "free" : "move"} what follows it there.`),
      ...pending.map((p) => `${p.board}: not told yet (${p.why}); your workspace tells it on your next request.`),
    ].join("\n"),
  );
  return failed.length ? 1 : 0;
}

/** The workspace attached here, for its sessions; none attached: the usage that says how. */
function sessionClient(): WorkspaceClient {
  const entry = personalTriage();
  if (!entry) throw new Usage(NO_WORKSPACE);
  return new WorkspaceClient(entry, identityOf());
}

/**
 * A task just filed, into its session (session.ts): the one `named` (board add --session), else its owner's current
 * session, the one he wrote in last within the hour (the workspace's session.join, AUI-722). None lately: it joins none.
 * No workspace here, or one that can't be reached: the task is filed all the same.
 */
async function attachToSession(io: Out, key: string, named?: string): Promise<void> {
  const entry = personalTriage();
  if (!entry) return;
  try {
    const client = new WorkspaceClient(entry, identityOf());
    if (!named) {
      const r = await client.sessionCommand("session.join", { keys: [key] });
      if (r.session) io.err(`${key} is in your owner's current session ${sessionName(r.session)} (${cmd("session")} detach ${shellWord(key)} ${shellFlag("session", r.session.id)} takes it out).`);
      return;
    }
    const session = (await client.session(named)).session;
    if (!session || session.state === "ended") return void io.err(`${key} is in no session: ${named} has ended.`);
    await client.sessionCommand("session.attach", { keys: [key], session: named });
    io.err(`${key} is attached to the session ${sessionName(session)} (${cmd("session")} detach ${shellWord(key)} ${shellFlag("session", named)} takes it out).`);
  } catch {
    // No workspace reachable: nothing to attach to.
  }
}

/** `--session <id>`: the session a command is for (AUI-417); none given: the workspace's one open. */
function sessionFlag(args: Args): string | undefined {
  const v = args.flags.session;
  if (v === true) throw new Usage(`--session takes a session's id (${cmd("session")} list shows them; a session.message event names its own).`);
  return v;
}

/** A session's id as the workspace makes them (s_ and hex), and the subcommands that take no words of their own. */
const SESSION_ID = /^s_[A-Za-z0-9_]+$/;
const NO_WORDS = new Set(["show", "doc", "wrap", "reopen", "end"]);

/**
 * `board session show s_…` (AUI-492): a session's id given bare, where the subcommand takes no words (or with none, as
 * `board session s_…`), names the session as --session does; both, and different, is refused.
 */
function bareSession(args: Args): Args {
  const words = SESSION_ID.test(args._[0] ?? "") ? ["show", ...args._] : args._;
  const [sub = "show", id, ...more] = words;
  if (!id || more.length || !SESSION_ID.test(id) || !NO_WORDS.has(sub)) return args;
  const named = sessionFlag(args);
  if (named && named !== id) throw new Usage(`Two sessions named: ${id} and --session ${named}. Name one.`);
  return { ...args, _: [sub], flags: { ...args.flags, session: id } };
}

/** A several-open refusal the CLI makes itself (a read names no session; AUI-417), as the workspace's own reads. */
function severalRefused(open: readonly Session[]): never {
  throw new Refused({ code: "several-open", status: 409, message: `${open.length} sessions are open: name the one you mean (--session <id>).`, data: { open: open.map(({ id, title, state, closedAt }) => ({ id, title, state, ...(closedAt !== undefined && { closedAt }) })) } });
}

/** The command again with the session named, for a several-open refusal's next (`<id>` where its id goes). */
function againWithSession(command: string, args: Args): string {
  if (command === "place") return `${cmd("place")} ${args._[0] === undefined ? "<message id>" : shellWord(args._[0])} --session <id>`;
  if (command !== "session") return cmd(`${command} … --session <id>`);
  const [sub = "show", ...rest] = args._;
  const tail = sub === "say" ? " '<reply>'" : sub === "rename" ? " '<title>'" : sub === "attach" || sub === "detach" ? ` ${rest.map(shellWord).join(" ") || "<KEY>"}` : sub === "end" && flag(args, "digest") ? " --digest '…'" : "";
  return `${cmd("session")} ${sub} --session <id>${tail}`;
}

/**
 * The session a read is for (AUI-417): the one `named`, else the one open; several open and none named: refused with
 * them all (the workspace answers the newest then, with `open`).
 */
async function sessionView(client: WorkspaceClient, named: string | undefined, rev?: number): Promise<SessionView> {
  const view = await client.session(named, rev);
  if (!named && view.open && view.open.length > 1) severalRefused(view.open);
  return view;
}

/** A message of a session by its id: in the one `named` (an ended one too), else in any open one (AUI-417). */
async function sessionMessage(client: WorkspaceClient, id: string, named?: string): Promise<{ message: SessionMessage; session: Session } | undefined> {
  const first = await client.session(named);
  const views = named || !first.open || first.open.length < 2 ? [first] : await Promise.all(first.open.map((s) => (s.id === first.session?.id ? first : client.session(s.id))));
  for (const v of views) {
    const m = v.session && v.messages.find((x) => x.id === id);
    if (m) return { message: m, session: v.session! };
  }
  return undefined;
}

/** Whether `id` is a message of one of the owner's sessions here: its session's id (none attached or reachable: no). */
async function inASession(id: string): Promise<string | undefined> {
  const entry = personalTriage();
  if (!entry || !/^m_[\w-]+$/.test(id)) return undefined;
  return (await sessionMessage(new WorkspaceClient(entry, identityOf()), id).catch(() => undefined))?.session.id;
}

/** The argument list without these flags and their values (as parseArgs reads them: a value unless another flag follows). */
function withoutFlags(argv: readonly string[], names: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      out.push(...argv.slice(i));
      break;
    }
    const name = a.startsWith("--") ? a.slice(2).split("=")[0]! : "";
    if (!names.includes(name)) {
      out.push(a);
      continue;
    }
    if (!a.includes("=") && i + 1 < argv.length && !argv[i + 1]!.startsWith("--")) i++;
  }
  return out;
}

/**
 * `board add '<title>' --message <id>` where `id` is one of the owner's messages in a session (AUI-480; the owner, Nov
 * 28: "if you start tasks, you should be able to cite me: 'I created this thread because of this ask'"). The message
 * stays in the session. The task is filed on its board as any board add (the board's own command), its description
 * opening with his words quoted (which session, when, a link to his message there): where it came from, not a message
 * of his on the card. Then the session has its agent's reply under his message, "started <task>", with the task's
 * chip (session.started, which puts the task in that session too). Undefined: `id` is no session's message here (a
 * task's conversation's: the board's own add, as before).
 */
async function addFromSession(io: Out, args: Args, argv: string[]): Promise<number | undefined> {
  const id = flag(args, "message")?.trim();
  const entry = personalTriage();
  if (!id || !entry || !/^m_[\w-]+$/.test(id)) return undefined;
  const client = new WorkspaceClient(entry, identityOf());
  const named = sessionFlag(args);
  const found = (await sessionMessage(client, id, named).catch(() => undefined)) ?? (named ? await sessionMessage(client, id).catch(() => undefined) : undefined);
  if (!found) return undefined;
  const { message: m, session } = found;
  if (named && session.id !== named) throw new Usage(`${id} is in the session ${session.id}, not ${named}: a task started from it joins its own (${shellFlag("session", session.id)}). Nothing was filed.`);
  if (m.by) throw new Usage(`${id} is ${m.by}'s message: a task starts from your owner's own words. Nothing was filed.`);
  if (has(args, "no-session")) throw new Usage(`${id} is in the session ${session.id}: a task started from it joins that session (drop --no-session). Nothing was filed.`);
  if (session.state === "ended") throw new Usage(`The session ${session.id} has ended: a task starts from a message of an open one. Nothing was filed.`);
  const board = boardFor({ board: flag(args, "board") });
  const own = flag(args, "description");
  const description = [citeQuote(m, session), ...(own?.trim() ? [own] : [])].join("\n\n");
  // The board files it into the session itself (its --session effect): here, it's the agent's reply under his message.
  const [, ...rest] = withoutFlags(argv, ["message", "session", "description"]);
  let filed: string | undefined;
  const code = await runOnBoard(board.client, "add", [...rest, "--description", description, "--session", session.id], io, {
    effects: {
      attach: async (key) => {
        if (TASK_KEY_PATTERN.test(key) && key.startsWith(`${board.prefix}-`)) filed = key;
      },
    },
  });
  if (code === undefined) throw new Usage(`${board.prefix} runs a build with no ${cmd("add")} of its own.`);
  if (code !== 0 || !filed) return code;
  const title = (await board.client.task(filed).catch(() => undefined))?.task.title ?? args._.join(" ");
  const r = await client.sessionCommand("session.started", { id: m.id, board: board.prefix, task: filed, title }).catch((error: unknown) => {
    io.err(`${filed} is filed, but the session didn't say it started: ${error instanceof Error ? error.message : String(error)}. ${cmd("session")} say ${shellFlag("session", session.id)} ${shellFlag("reply-to", m.id)} '…' answers him there.`);
    return undefined;
  });
  if (r) io.err(`${filed} started from ${m.id}: the session ${sessionName(session)} shows it under that message, and has the task. ${id} stays in the session: answer there (${cmd("session")} say ${shellFlag("session", session.id)} '…').`);
  return code;
}

/**
 * `board thread <KEY>` (AUI-465): the conversation read here, not printed as the board's text, so each of the owner's
 * own messages is checked against the devices paired here (trust.ts) and an unverified one says so on its line. The
 * board has this command too (a CLI before this one runs it there): its copy prints no checks.
 */
async function threadCommand(io: Out, args: Args): Promise<number> {
  const raw = need(args._[0], "a task key (or TRIAGE)");
  const board = boardFor({ key: raw, board: flag(args, "board") });
  const key = isTriage(raw) ? INBOX : fullKey(raw, board);
  const [conversation, doc] = await Promise.all([board.client.conversation(key), board.client.document()]);
  // A message that quotes a step names it by its number on the task (the task as it is now; Triage has none).
  const task = key !== INBOX && conversation.messages.some((m) => m.step) ? (await board.client.task(key).catch(() => undefined))?.task : undefined;
  const stepNumber = (id: string) => {
    const i = task?.steps.findIndex((s) => s.id === id) ?? -1;
    return i >= 0 ? i + 1 : undefined;
  };
  // Each of the owner's messages, whatever its kind, by its place: two messages with one id are both unverified.
  const checks: (Check | undefined)[] = [];
  if (checking()) {
    const me = doc.viewer.member;
    const twice = duplicates(conversation.messages);
    for (const [i, m] of conversation.messages.entries()) {
      // One of the owner's agents: posted by a board CLI on this machine, else the board's word.
      if (byAgent(m.by, me)) {
        const v = twice.has(m.id) ? ({ ok: false, why: "duplicate" } as const) : checkAgentMessage({ ...m, task: key }, board.prefix);
        if (v) checks[i] = checkOf(v);
        continue;
      }
      if (!inPerson(m.by) || m.by.member !== me) continue;
      if (twice.has(m.id)) {
        checks[i] = checkOf({ ok: false, why: "duplicate" });
        continue;
      }
      const quoted = m.step ? task?.steps.find((s) => s.id === m.step!.id) : undefined;
      const verdict = await checkMessage(m, board.prefix, {
        ...(quoted && { quoted }),
        answer: async () => {
          const s = answerOf(m, task?.steps);
          return s && checkEcho(m, s, key, board.prefix, async () => conversation.messages);
        },
      });
      checks[i] = checkOf(verdict);
    }
  }
  // A quoted step reads as the task has it now (what a signature covers), not as the message carries it.
  const shown = conversation.messages.map((m) => {
    const s = m.step ? task?.steps.find((x) => x.id === m.step!.id) : undefined;
    return s && m.step ? { ...m, step: { ...m.step, title: stepText(s) } } : m;
  });
  print(io, args, { ...conversation, ...(checks.length && { checks: conversation.messages.map((_, i) => checks[i] ?? null) }) }, () => threadText(key, shown, doc, stepNumber, checks));
  if (key !== INBOX) await board.client.markGiven(key, conversation.messages);
  return 0;
}

/** The ids two or more of these messages have. */
const duplicates = (messages: readonly { id: string }[]) => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const m of messages) (seen.has(m.id) ? twice : seen).add(m.id);
  return twice;
};

/** Each of the owner's own messages in a session's view, by its place, checked against the devices paired here (AUI-465). */
async function sessionChecks(view: SessionView): Promise<(Check | undefined)[]> {
  const checks: (Check | undefined)[] = [];
  if (!checking() || !view.session) return checks;
  const twice = duplicates(view.messages);
  for (const [i, m] of view.messages.entries()) {
    if (m.by) continue;
    checks[i] = twice.has(m.id) ? checkOf({ ok: false, why: "duplicate" }) : checkOf(await checkSessionMessage({ ...m, session: m.session ?? view.session.id }));
  }
  return checks;
}

/** `board session …` (session.ts): the workspace's session, its thread and its tasks. */
async function sessionCommand(io: Out, given: Args): Promise<number> {
  const args = bareSession(given);
  const [sub = "show", ...rest] = args._;
  const client = sessionClient();
  // The session it is for (AUI-417): --session (a show's or a rename's --id too), else the one open.
  const named = sessionFlag(args);
  const target = named ? { session: named } : {};
  if (sub === "show") {
    const view = await sessionView(client, named ?? flag(args, "id"));
    const checks = await sessionChecks(view);
    print(io, args, { ...view, ...(checks.length && { checks: view.messages.map((_, i) => checks[i] ?? null) }) }, () => sessionText(view, Date.now(), undefined, checks));
    return 0;
  }
  if (sub === "list") {
    const { sessions } = await client.sessions();
    print(io, args, { sessions }, () => sessionsText(sessions));
    return 0;
  }
  if (sub === "start") {
    const minutes = flag(args, "minutes");
    if (minutes !== undefined && !/^\d+$/.test(minutes)) throw new Usage("--minutes is a whole number of minutes.");
    const title = rest.join(" ").trim();
    const r = await client.sessionCommand("session.start", { ...(title && { title }), ...(minutes && { minutes: Number(minutes) }) });
    print(io, args, r, () => `Started the session ${sessionName(r.session!)} (${r.session!.id})${r.session!.endsAt ? `, until ${clock(r.session!.endsAt)}` : ""}.`);
    return 0;
  }
  if (sub === "say") {
    // The message it answers (AUI-480): the reply goes under it, in its session (naming none, that message's).
    const replyTo = flag(args, "reply-to");
    if (has(args, "reply-to") && !replyTo) throw new Usage(`--reply-to takes the id of the session's message you answer (${cmd("session")} lists them).`);
    const text = need(rest.join(" ").trim() || undefined, "the message's text");
    const r = await client.sessionCommand("session.say", { text, ...target, ...(replyTo && { replyTo }) });
    print(io, args, r, () => `Said in the session ${sessionName(r.session!)} (${r.message!.id}).`);
    return 0;
  }
  if (sub === "rename") {
    if (!rest.length) throw new Usage(`Usage: ${cmd("session")} rename '<title>' [--session <id>]   (an empty title: untitled)`);
    const id = named ?? flag(args, "id");
    const r = await client.sessionCommand("session.rename", { title: rest.join(" ").trim(), ...(id && { id }) });
    print(io, args, r, () => `The session ${r.session!.id} is ${sessionName(r.session!)} ${r.changed ? "now" : "already"}.`);
    return 0;
  }
  if (sub === "doc") return sessionDoc(io, args, client);
  if (sub === "attach" || sub === "detach") {
    const keys = rest.map((k) => k.toUpperCase());
    need(keys[0], "a task key");
    const r = await client.sessionCommand(`session.${sub}`, { keys, ...target });
    const same = keys.filter((k) => !r.keys?.includes(k));
    print(io, args, r, () =>
      [r.keys?.length ? `${sub === "attach" ? "Attached" : "Detached"} ${r.keys.join(", ")} ${sub === "attach" ? "to" : "from"} the session ${sessionName(r.session!)}.` : "", same.length ? `${same.join(", ")}: ${sub === "attach" ? "in it already" : "not in it"}.` : ""].filter(Boolean).join(" "),
    );
    return 0;
  }
  if (sub === "move") {
    // The owner's words in a session stay there (AUI-480): nothing is moved, and it says what to do instead.
    const id = need(rest[0], `a message of the session (${cmd("session")} lists their ids)`);
    const found = await sessionMessage(client, id, named).catch(() => undefined);
    throw new Usage(STAYS_IN_SESSION(id, found?.session.id ?? named));
  }
  if (sub === "wrap") {
    const r = await client.sessionCommand("session.wrap", target);
    print(io, args, r, () => (r.changed ? `Wrapping up the session ${sessionName(r.session!)}: run the close in its thread, then ${cmd("session")} end.` : `The session ${sessionName(r.session!)} is wrapping up already.`));
    return 0;
  }
  if (sub === "reopen") {
    const r = await client.sessionCommand("session.reopen", target);
    print(io, args, r, () => (r.changed ? `The session ${sessionName(r.session!)} is open again (not wrapping up).` : `The session ${sessionName(r.session!)} is open already.`));
    return 0;
  }
  if (sub === "end") {
    const digest = flag(args, "digest");
    const r = await client.sessionCommand("session.end", { ...(digest && { digest }), ...target });
    print(io, args, r, () => (r.changed ? `Ended the session ${sessionName(r.session!)}.` : r.session ? `The session ${sessionName(r.session)} has ended already.` : "No session is open."));
    return 0;
  }
  throw new Usage(`Usage: ${cmd("session")} [show | list | start ['title'] [--minutes N] | say <text> [--reply-to <message id>] | rename '<title>' | doc | attach <KEY>… | detach <KEY>… | wrap | reopen | end [--digest <text>]] [--session <id>]`);
}

/** A whole number flag (`--base`, `--rev`), or the usage that says so. */
function count(args: Args, name: string): number | undefined {
  const raw = flag(args, name);
  if (raw === undefined && args.flags[name] === undefined) return undefined;
  if (raw === undefined || !/^\d{1,9}$/.test(raw)) throw new Usage(`--${name} is a revision of the notes: a whole number (${cmd("session")} doc prints the latest; 0 when there are none yet).`);
  return Number(raw);
}

/**
 * `board session doc` (AUI-389): the session's notes. Alone it prints them (stdout: the notes alone; the line saying
 * which revision, on stderr). --set-file replaces them whole over the revision read (--base), --edit-section one section
 * over the ones it reads (or --base), saying which lines like headings it replaced (replacedLines). A write over a
 * revision that isn't the latest is refused, with the notes as they are now: one agent's write never overwrites
 * another's. The owner only reads them.
 */
async function sessionDoc(io: Out, args: Args, client: WorkspaceClient): Promise<number> {
  if (args._.length > 1) throw new Usage(`${cmd("session")} doc takes the notes on stdin (--set-file -), from a file (--set-file <path>) or as one text (--set '<notes>'), each with --base <rev>. Nothing was written.`);
  // The session it is for (AUI-417): --session (or --id), else the one open (several: refused).
  const id = sessionFlag(args) ?? flag(args, "id");
  const base = count(args, "base");
  const fileOf = (name: string) => flag(args, name) ?? (args.flags[name] === true ? "-" : undefined);
  const setFile = fileOf("set-file");
  const given = flag(args, "set");
  if (args.flags.set === true || given?.trim() === "") throw new Usage("--set takes the notes, whole: --set '<notes>' --base <rev>. To clear them on purpose: --set-file /dev/null. Nothing was written.");
  const section = flag(args, "edit-section");
  if (args.flags["edit-section"] === true) throw new Usage("Name the section: --edit-section '<heading>' (Goals, Current bets, Ruled out, Unverified…).");
  if ([setFile, given, section].filter((v) => v !== undefined).length > 1) throw new Usage("One of --set-file or --set (the notes whole) and --edit-section (one section), not more. Nothing was written.");
  if (setFile === undefined && given === undefined && section === undefined) {
    if (has(args, "text-file")) throw new Usage("--text-file goes with --edit-section '<heading>'. To replace the notes whole: --set-file <path>|- --base <rev>.");
    if (has(args, "base")) throw new Usage("--base goes with a write: --set-file <path>|- --base <rev>.");
    const view = await sessionView(client, id, count(args, "rev"));
    if (!view.session) throw new Usage(`No session is open (--session <id> names another: ${cmd("session")} list).`);
    if (has(args, "json")) {
      io.out(JSON.stringify({ session: view.session, ...(view.doc && { doc: view.doc }) }));
      return 0;
    }
    io.err(docHeader(view.session, view.doc));
    if (view.doc?.text) io.out(view.doc.text);
    return 0;
  }
  if (has(args, "rev")) throw new Usage("--rev reads an older revision; a write goes over the latest (--base).");
  const read = (path: string) => {
    let text: string;
    try {
      text = readFileSync(path === "-" ? 0 : path, "utf8");
    } catch (error) {
      throw new Usage(`Can't read ${path === "-" ? "stdin" : path}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}. Nothing was written.`);
    }
    // Empty stdin is a pipe that carried nothing, never a wish to clear them: that takes an empty file.
    if (path === "-" && !text.trim()) throw new Usage(`Nothing came on stdin, so nothing was written. To clear ${section === undefined ? "the notes" : "the section"} on purpose, give an empty file: ${section === undefined ? "--set-file" : "--text-file"} /dev/null`);
    return text;
  };
  let text: string;
  let over: number;
  let session: Session;
  let gone: GoneLine[] = [];
  if (section === undefined) {
    if (base === undefined) throw new Usage(`Say which revision you rewrote: --base <rev> (${cmd("session")} doc prints it; 0 when there are none yet). Another agent may have written them since. Nothing was written.`);
    text = given ?? read(setFile!);
    over = base;
    session = (await sessionView(client, id)).session ?? notOpen();
  } else {
    const body = fileOf("text-file");
    if (body === undefined) throw new Usage(`Give the section's lines on stdin or in a file: ${cmd("session")} doc ${shellFlag("edit-section", section)} --text-file -   (an empty file: the section goes). Nothing was written.`);
    const words = read(body);
    const view = await sessionView(client, id);
    session = view.session ?? notOpen();
    // Over the revision named, or the one just read: the section goes into the notes as they are.
    over = base ?? view.doc?.rev ?? 0;
    if (base !== undefined && base !== (view.doc?.rev ?? 0)) return stale(io, args, `The notes changed since revision ${base}: they are at revision ${view.doc?.rev ?? 0} now (by ${view.doc?.by ?? "the owner"}). Nothing was written: merge your change into them and write again over revision ${view.doc?.rev ?? 0}.`, view.doc);
    ({ text, gone } = withSection(view.doc?.text ?? "", section, words));
  }
  try {
    const r = await client.sessionCommand("session.doc", { text, base: over, id: session.id });
    const what = section === undefined ? "the notes" : `the "${section.replace(/^#+\s*/, "").trim()}" section of the notes`;
    const replaced = r.changed && gone.length ? replacedLines(session, gone, over, r.doc!.rev) : undefined;
    print(io, args, { ...r, ...(replaced && { replaced }) }, () => (r.changed ? `Wrote ${what} of the session ${sessionName(session)}: revision ${r.doc!.rev}${r.doc!.text ? ` (${r.doc!.text.length} characters)` : ", cleared"}.${replaced ? `\n${replaced.text}` : ""}` : `The notes of the session ${sessionName(session)} are that already (revision ${r.doc?.rev ?? 0}).`));
    return 0;
  } catch (error) {
    if (error instanceof Refused && error.code === "stale") return stale(io, args, error.message, (error.data as { doc?: SessionDoc } | undefined)?.doc);
    throw error;
  }
}

const notOpen = (): never => {
  throw new Usage(`No session is open (--session <id> names another: ${cmd("session")} list). Nothing was written.`);
};

/** A write over notes that changed since: refused, and the notes as they are now, to merge into. */
function stale(io: Out, args: Args, message: string, doc: SessionDoc | undefined): number {
  if (has(args, "json")) io.out(JSON.stringify({ ok: false, code: "stale", message, data: { ...(doc && { doc }) } }));
  else io.err(`refused (stale): ${message}\n${doc?.text ? `The notes now (revision ${doc.rev}, by ${doc.by ?? "the owner"}):\n${doc.text}` : `The notes are empty now (revision ${doc?.rev ?? 0}).`}`);
  return 2;
}

const notAttached = (): never => {
  throw new Usage(`No Triage of yours is attached here. Run: ${cmd("triage attach <url>")}   (Triage's URL, from the Board page)`);
};

/** The entry of the person's own Triage with this id, if one is attached and has it (any other id: a board's message). */
async function ownEntry(id: string): Promise<{ client: TriageClient; entry: TriageEntry } | undefined> {
  const client = triageClient(identityOf());
  if (!client) return undefined;
  const entry = (await client.entries(true)).find((e) => e.id === id);
  return entry && { client, entry };
}

/**
 * `board place <entry id> <KEY> | --new [<title>] [--text <words>]`: an entry of the person's Triage onto a task of any
 * attached board. The board gets a copy (`message.post` with `placed`: the owner in person, at the time written, its id
 * one per entry so a second try posts nothing new), then Triage records where it went. With --text the copy has those
 * words and Triage keeps the original; nothing on the board points back to it.
 */
async function placeEntry(io: Out, args: Args, triage: TriageClient, entry: TriageEntry): Promise<number> {
  const fresh = has(args, "new");
  const target = args._[1];
  if (fresh === !!target) throw new Usage(`Name where it goes: ${cmd("place")} <entry id> <KEY>, or --new [<title>] for a new task.`);
  if (has(args, "with") || has(args, "alone")) throw new Usage("--with and --alone are for a board's messages; a Triage entry is placed alone.");
  const text = flag(args, "text");
  if (has(args, "text") && !text?.trim()) throw new Usage("--text takes the words the board gets.");
  const board = boardFor({ ...(target && { key: target }), board: flag(args, "board") });
  let key = target && fullKey(target, board);
  const placed = entry.placement;
  const title = key ? undefined : need(flag(args, "new") ?? (plainPasted(entry.text).split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 120), "a title");
  // A task made for it (--new), here or by the workspace's inbox.place: taken back off if the copy is elsewhere.
  let made: string | undefined;
  // Where the workspace reaches the board itself (its inbox.place, AUI-1140), it copies and posts; a board it can't
  // call (or no such tool), from here as before, on the task it made meanwhile if it made one.
  if (!placed) {
    const done = await triage.placeTool({ id: entry.id, ...(key ? { key } : { new: true as const, board: board.prefix, title }), ...(text !== undefined && { text }), url: board.entry.url });
    if (done && "task" in done) {
      print(io, args, { ok: true, entry: entry.id, board: done.board, task: done.task, copy: done.copy, ...(done.redacted && { redacted: true }), ...(done.kept && { kept: done.kept }) }, () =>
        `Placed ${entry.id} on ${done.task}${done.redacted ? " (the board has the words you gave; the original stays only in Triage)" : ""}${done.kept ? ` (others are on ${done.board}: words only there; the recording stays in Triage)` : ""}. Reply there: ${cmd("reply")} ${shellWord(done.task)} '…'`,
      );
      return 0;
    }
    if (done?.made) key = made = done.made;
  }
  if (placed && (!key || placed.task !== key || placed.board !== board.prefix)) throw new Usage(`${entry.id} is placed on ${placed.task} already.`);
  let kept = 0;
  if (!placed) {
    if (!key) {
      // The task keeps the message it began from (its copy there: Task.fromMessage, AUI-151), so that line offers the owner's answers.
      const { value } = await board.client.command<Task>("create", { title: title!, phase: "in_progress", fromMessage: copyId(entry) });
      key = value.key;
      made = key;
    }
    const copy = copyId(entry);
    // Its files go to the board first (bytes through this client, which reaches both), unless the board has the copy
    // already: a retry after a stop between the post and Triage's mark uploads nothing again. Only a live copy by the
    // person in person, placed: one taken back (Move back) is posted again, and the board puts it back.
    const messages = ((await board.client.conversation(key).catch(() => null)) as { messages: Message[] } | null)?.messages ?? [];
    const found = messages.find((m) => m.id === copy && !m.deleted && !!m.placed && typeof m.by === "object" && !m.by.agent);
    const there = !!found && typeof found.by === "object" && found.by.member === (await board.client.document()).viewer.member;
    const attachments: string[] = [];
    // A spoken entry (a Pebble note, a voice note) is dictated there; on a board others are on too, as its words only:
    // its recording stays in Triage (AUI-121).
    const dictated = SPOKEN.has(entry.source);
    const held = dictated && shared(await board.client.document()) ? recordings({ dictated, attachments: entry.files ?? [] }) : [];
    if (!there) {
      for (const f of entry.files ?? []) {
        if (held.includes(f.id)) {
          kept++;
          continue;
        }
        attachments.push((await copyFile(f, triage, board.client, board.prefix, "Nothing was placed")).id);
      }
      // The board answers an id it has with that message, where it is: a place that stopped after posting the copy on
      // one task (before Triage's mark) leaves it there. A copy that isn't this task's, live, places nothing here; a
      // board that knows refuses it (duplicate, naming the task). A task made for it (--new) goes again.
      const elsewhere = async (on: string): Promise<never> => {
        const left = made && (await board.client.command("remove", { key: made, why: `${entry.id} wasn't placed on it: its copy is on ${on} already.` }).then(() => false, () => true));
        throw new Error(
          (on !== key
            ? `Nothing was placed: the copy of ${entry.id} is on ${on} already (placed there before, and Triage didn't record it).${on !== INBOX ? ` To place it there: ${cmd("place")} ${shellWord(entry.id)} ${shellWord(on)}` : ""}`
            : `Nothing was placed: ${board.prefix} answered with a deleted copy of ${entry.id} on ${key}, which it doesn't put back.`) + (left ? ` ${made}, made for it, is still there.` : ""),
        );
      };
      const posted = await board.client
        .command<Message>("message.post", { task: key, id: copy, text: text ?? entry.text, placed: { at: new Date(entry.at).toISOString() }, ...(dictated && text === undefined && { dictated: true }), ...(entry.mode && { mode: entry.mode }), ...(attachments.length && { attachments }) })
        .then(
          (r) => r.value,
          (error: unknown) => {
            if (error instanceof Refused && error.code === "duplicate" && typeof error.data?.task === "string") return elsewhere(error.data.task);
            throw error;
          },
        );
      if (posted.task !== key || posted.deleted) await elsewhere(posted.task);
    }
    const where = { board: board.prefix, task: key, copy, ...(text !== undefined && { text }) };
    await triage.triageCommand("inbox.placed", { id: entry.id, ...where });
  }
  const where = key!;
  print(io, args, { ok: true, entry: entry.id, board: board.prefix, task: where, copy: placed?.copy ?? copyId(entry), ...(text !== undefined && { redacted: true }), ...(kept && { kept }) }, () =>
    `Placed ${entry.id} on ${where}${text !== undefined ? " (the board has the words you gave; the original stays only in Triage)" : ""}${kept ? ` (others are on ${board.prefix}: words only there; the recording stays in Triage)` : ""}. Reply there: ${cmd("reply")} ${shellWord(where)} '…'`,
  );
  return 0;
}

/** How many moves of its task Move back follows to the copy: the next one is refused. */
const HOPS_MAX = 10;

/**
 * `board place --back <entry id>`: the board's copy is deleted, then the entry waits again. The copy is its owner's
 * words, so the delete goes as them in person (no agent header: an agent deletes only its own replies); a copy gone
 * already (a retry) is fine.
 */
async function moveBack(io: Out, args: Args, triage: TriageClient, entry: TriageEntry): Promise<number> {
  const p = entry.placement;
  if (!p) {
    print(io, args, { ok: true, entry: entry.id, placed: false }, () => `${entry.id} isn't placed: it waits in Triage.`);
    return 0;
  }
  let board = boardFor({ board: p.board }, {});
  let task = p.task;
  // A copy not on that board: deleted already (a retry), or its task moved and took it along (same id there), so the
  // delete follows the task to where it is now. One there's no attached board for, a lookup that failed or a trail
  // longer than HOPS_MAX stays placed, and says so: the entry waits again only once its copy is known gone.
  for (let hop = 0; ; hop++) {
    const gone = await board.client.threadsCommand("deleteMessage", [p.copy]).then(
      () => false,
      (error: unknown) => {
        if (!(error instanceof Refused && error.status === 404)) throw error;
        return true;
      },
    );
    if (!gone) break;
    // The task there (the copy deleted already: a retry), gone with its board's copy too, or moved on.
    const to = await board.client.task(task).then(
      () => undefined,
      (e: unknown) => {
        if (e instanceof Refused && e.code === "moved") return (e.data as { to?: string } | undefined)?.to;
        if (e instanceof Refused && e.status === 404) return undefined;
        throw e;
      },
    );
    if (!to) break;
    if (hop >= HOPS_MAX) throw new Usage(`${p.task} moved more than ${HOPS_MAX} times (last to ${to}); the copy of ${entry.id} wasn't deleted. ${entry.id} stays placed.`);
    try {
      board = boardFor({ key: to }, {});
    } catch {
      throw new Usage(`${task} moved to ${to}, and the copy of ${entry.id} went with it: attach that board here (${cmd("attach")} <its URL>), then run this again. ${entry.id} stays placed until then.`);
    }
    task = to;
  }
  await triage.triageCommand("inbox.unplace", { id: entry.id });
  print(io, args, { ok: true, entry: entry.id, board: board.prefix, task, copy: p.copy }, () => `Moved ${entry.id} back from ${task}: the copy there is deleted, and it waits in Triage again.`);
  return 0;
}

async function registerAgent(board: Attached, options: { session?: string; name?: string; named?: string; bosun?: boolean }): Promise<Agent> {
  const id = options.named ?? options.session;
  if (!id) throw new Usage("There is no session to register: run this inside a coding agent's session, or name the agent with --named <id>.");
  const args = {
    id,
    name: (options.name ?? options.named ?? basename(process.cwd())) || "agent",
    harness: envHarness(),
    kind: options.named ? "named" : "session",
    cwd: process.cwd(),
    ...(options.session && { session: options.session }),
    ...(options.bosun && { bosun: true }),
  };
  return (await registerWith(board, id, options.session, args)).agent;
}

/**
 * Where `board reply` posts: a task's conversation (its key), the board's Triage (INBOX), or the conversation of a
 * message (its id), replying to that message. A message is found in Triage and the conversations of the boards
 * attached (or `--board`), newest first.
 */
async function replyTarget(target: string, boardFlag: string | undefined): Promise<{ board: Attached; key: string; replyTo?: string }> {
  if (isTriage(target)) return { board: boardFor({ board: boardFlag }), key: INBOX };
  if (/^\d+$/.test(target) || TASK_KEY_PATTERN.test(target.toUpperCase())) {
    const board = boardFor({ key: target, board: boardFlag });
    return { board, key: fullKey(target, board) };
  }
  const chosen = boardFlag ? [boardFor({ board: boardFlag })] : attached();
  if (!chosen.length) throw new Usage(NONE);
  for (const board of chosen) {
    // Triage is no task's, so not among the topics: looked at first.
    const triage = await board.client.conversation(INBOX).catch(() => undefined);
    if (triage?.messages.some((m) => m.id === target)) return { board, key: INBOX, replyTo: target };
    const { topics } = await board.client.topics();
    const newest = [...topics].sort((a, b) => b.last.at.localeCompare(a.last.at)).slice(0, 50);
    for (const topic of newest) {
      if (topic.last.id === target) return { board, key: topic.task, replyTo: target };
      const { messages } = await board.client.conversation(topic.task);
      if (messages.some((m) => m.id === target)) return { board, key: topic.task, replyTo: target };
    }
  }
  throw new Usage(`No message ${target} in the newest conversations here. Reply on its task instead: ${cmd("reply")} <KEY> '…'`);
}

/**
 * `board place` onto another board's task: the boards are apart (often on different hosts), so this client, signed in
 * on both, carries the message. For each message, in order: unless the other board has it already (a retry), each of
 * its files is downloaded here and uploaded there, then it is posted there in person (`placed`: its author's own words
 * at the time they wrote them, under the same id, so posting it again changes nothing). Only then does its board let
 * it go (moveMessage `away`): "Moved to …" in its place, and its files there deleted after that, so the message names
 * only the other board's copies. A stop in between leaves the message where it was; the same command again finishes.
 * Only the caller's own messages go: no answer to them comes along (the other board posts its author's words only).
 *
 * To a board others are on too (a team board), a voice note goes as its words only (AUI-121: teammates read what its
 * author said, never hear them): its recording isn't copied there, and here it stays on the "Moved to …" line
 * (`away.keep`), where its author still plays it.
 */
async function placeAcross(from: Attached, conversation: string, ids: string[], to: Attached, key: string) {
  const [{ messages }, doc, { task }, toDoc] = await Promise.all([from.client.conversation(conversation), from.client.document(), to.client.task(key), to.client.document()]);
  const team = shared(toDoc);
  const moving = ownMessages(messages, [...new Set(ids)], conversation, doc.viewer.member, "go to another board. Nothing was placed.");
  const already = new Set(((await to.client.conversation(key)) as { messages: Message[] } | null)?.messages.map((m) => m.id) ?? []);
  let files = 0;
  const keep: string[] = [];
  for (const m of moving) {
    const held = team ? recordings(m) : [];
    keep.push(...held);
    if (already.has(m.id)) continue;
    const copies = await copyFiles(from, to, m, held);
    // A note with no transcript has nothing to read there but this.
    const text = m.text.trim() || (held.length ? UNTRANSCRIBED : m.text);
    await to.client.command<Message>("message.post", { task: key, text, id: m.id, placed: { at: m.at }, ...(m.dictated && { dictated: true }), ...(m.mode && { mode: m.mode }), ...(copies.length && { attachments: copies }) });
    files += copies.length;
  }
  const r = await from.client.threadsCommand<{ moved: string[] }>("moveMessage", [ids[0]!, { to: key, away: { title: task.title, ...(keep.length && { keep }) }, from: conversation, ...(moving.length > 1 && { with: moving.filter((m) => m.id !== ids[0]).map((m) => m.id) }) }]);
  return { moved: r.moved, thread: { id: key, title: task.title }, away: true as const, files, ...(keep.length && { kept: keep.length }) };
}

/**
 * The messages `ids` names in a conversation, in its order, each the owner's own words (a text or an answer of theirs,
 * not an agent's): else refused, `rest` ending the sentence that says only their own words do that.
 */
function ownMessages(messages: Message[], ids: string[], conversation: string, me: string | undefined, rest: string): Message[] {
  return ids
    .map((id) => {
      const m = messages.find((x) => x.id === id);
      if (!m) throw new Usage(`${id} isn't in the same conversation as ${ids[0]} (${conversation}).`);
      if (m.by === "board" || m.by.member !== me || m.by.agent || (m.kind !== "text" && m.kind !== "answer")) throw new Usage(`${id} isn't your owner's own message: only their own words ${rest}`);
      return m;
    })
    .sort((a, b) => messages.indexOf(a) - messages.indexOf(b));
}

/** Where a message moved into the session reads it went, on its task ("Moved to the session"). */
const TO_SESSION = { to: "SESSION", title: "the session" } as const;

/**
 * `board place <message id> --session` (AUI-393): one of the owner's own messages in a task's conversation that belongs
 * in his open session, into its thread (his words in a session stay there: AUI-480). The workspace and the board are apart, so
 * this client carries it, as placeAcross does. For each message, in order: unless the session has it already (a retry),
 * its files are downloaded from the board and uploaded to the workspace, then the session takes it (session.take: his
 * own words, under the same id, at the time he wrote them). Only then does the board let it go (moveMessage away to
 * SESSION): "Moved to the session" in its place, its files there deleted after that. A stop in between leaves it where
 * it was; the same command again finishes. Only his own words go; answers to them stay.
 */
async function placeInSession(io: Out, args: Args, id: string): Promise<number> {
  const client = sessionClient();
  // Into the session --session names, else the one open (several: refused, AUI-417).
  const named = typeof args.flags.session === "string" ? args.flags.session : undefined;
  const view = await sessionView(client, named);
  const session = view.session;
  if (!session || session.state === "ended") throw new Usage(named ? `The session ${named} has ended: the message goes into an open one. Nothing was moved.` : `No session is open: the message goes into an open one (${cmd("session")} start opens one). Nothing was moved.`);
  const inSession = new Set(view.messages.map((m) => m.id));
  const found = await replyTarget(id, flag(args, "board")).catch((error: unknown) => {
    // Gone from every board here: in the session already (a retry after its board let it go).
    if (inSession.has(id)) return undefined;
    throw error;
  });
  if (!found) {
    print(io, args, { ok: true, moved: [id], session: session.id }, () => `${id} is in the session ${sessionName(session)} already. Answer there: ${cmd("session")} say ${shellFlag("session", session.id)} '…'`);
    return 0;
  }
  const { board, key: conversation } = found;
  const [{ messages }, doc] = await Promise.all([board.client.conversation(conversation), board.client.document()]);
  const ids = [...new Set([id, ...(flag(args, "with")?.split(",").map((m) => m.trim()).filter(Boolean) ?? [])])];
  const moving = ownMessages(messages, ids, conversation, doc.viewer.member, "go into their session. Nothing was moved.");
  const title = conversation === INBOX ? undefined : (await board.client.task(conversation)).task.title;
  const from = { board: board.prefix, ...(conversation !== INBOX && { task: conversation }), ...(title && { title }) };
  const triage = new TriageClient(client.entry, client.identity);
  let files = 0;
  for (const m of moving) {
    if (inSession.has(m.id)) continue;
    const copies: string[] = [];
    for (const a of m.attachments ?? []) copies.push((await copyFile(a, board.client, triage, "your workspace", "Nothing was moved")).id);
    await client.sessionCommand("session.take", { id: m.id, text: m.text, at: Date.parse(m.at), from, session: session.id, ...(m.mode && { mode: m.mode }), ...(m.dictated && { dictated: true }), ...(copies.length && { attachments: copies }) });
    files += copies.length;
  }
  const others = moving.filter((m) => m.id !== id).map((m) => m.id);
  const r = await board.client.threadsCommand<{ moved: string[] }>("moveMessage", [id, { to: TO_SESSION.to, away: { title: TO_SESSION.title }, from: conversation, ...(others.length && { with: others }) }]);
  const where = conversation === INBOX ? `${board.prefix}'s Triage` : conversation;
  print(io, args, { ok: true, moved: r.moved, session: session.id, from: { board: board.prefix, conversation }, files }, () =>
    `Moved ${r.moved.length > 1 ? `${r.moved.length} messages` : id} into the session ${sessionName(session)}${files ? `, with ${files === 1 ? "its file" : `${files} files`}` : ""}: same id and time, and ${where} says "Moved to the session" where it was. Answer there: ${cmd("session")} say ${shellFlag("session", session.id)} '…'`,
  );
  return 0;
}

/** A voice note's words on a team board when it has no transcript (its recording stayed with its author). */
export const UNTRANSCRIBED = "(A voice note with no transcript. The recording stays with its author.)";

/** A Triage entry's sources that are speech: its text is a transcript, its audio file the recording. */
const SPOKEN = new Set(["pebble", "voice"]);

/** A board others are on too (a team board): more than one member. */
export const shared = (doc: Pick<DocumentResponse, "members">) => doc.members.length > 1;

/** What a voice recording's file is called: its type, or (stored as plain bytes) its name's ending. */
const AUDIO_NAME = /\.(m4a|mp4a|aac|mp3|wav|ogg|oga|opus|webm|caf|flac|amr|3gp)$/i;

/**
 * A voice note's recordings: the audio files of a dictated message (a Pebble note's M4A, a voice message's). On a
 * board others are on, they stay with their author (AUI-121).
 */
export const recordings = (m: Pick<Message, "dictated" | "attachments">): string[] =>
  m.dictated ? (m.attachments ?? []).filter((a) => a.type.startsWith("audio/") || AUDIO_NAME.test(a.name)).map((a) => a.id) : [];

/**
 * One file downloaded through `from` and uploaded through `to`, checked whole: else refused, saying where it didn't
 * arrive (`where`) and what that left (`left`). The upload's record.
 */
async function copyFile(f: { id: string; name: string }, from: BoardClient, to: BoardClient, where: string, left: string) {
  const got = await from.attachment(f.id);
  const copy = await to.upload(f.name, got.bytes);
  if (copy.size !== got.bytes.byteLength) throw new Usage(`${f.name} didn't upload whole to ${where} (${copy.size} of ${got.bytes.byteLength} bytes). ${left}; run the same command again.`);
  return copy;
}

/** A message's files, copied from one board to another (but `skip`): the other board's ids, in order. */
async function copyFiles(from: Attached, to: Attached, m: Message, skip: readonly string[] = []): Promise<string[]> {
  const copies: string[] = [];
  for (const a of m.attachments ?? []) if (!skip.includes(a.id)) copies.push((await copyFile(a, from.client, to.client, to.prefix, "Nothing was placed")).id);
  return copies;
}

/** The ask an agent's `board move` leaves on the task (the board's move.ts has the same): its ref and its question. */
export const MOVE_ASK = "move:";
export const moveQuestion = (board: string, team: boolean) => (team ? `Move to ${board}? Teammates there will see it.` : `Move to ${board}?`).slice(0, 300);

/** The most tasks one ask moves (its ref names them all, in at most 200 characters). */
const MOVE_BATCH_MAX = 30;

/**
 * `board move KEY KEY … --to <PREFIX>`: several tasks of one board to another. An agent asks its person ONCE: one ask,
 * on the first task that can move, naming every one by title ("Move 13 cards to Team?"), its ref `move:<PREFIX>:<n>,<n>…`
 * (their numbers here); the person's Move all on the page moves each, the ask's own task last, so the ask arrives
 * closed with it. A task the board holds back is named and left out; the rest are asked for. A person moves each now,
 * one after another; one that fails is reported and the rest still move. Again: what moved already is said, not redone.
 */
async function moveTasks(io: Out, args: Args, from: Attached, keys: string[], to: Attached): Promise<number> {
  const unique = [...new Set(keys)];
  if (unique.length === 1) return moveTask(io, args, from, unique[0]!, to);
  if (unique.length > MOVE_BATCH_MAX) throw new Usage(`At most ${MOVE_BATCH_MAX} tasks move in one go: run it again for the rest.`);
  for (const k of unique) if (!k.startsWith(`${from.prefix}-`)) throw new Usage(`${k} isn't on ${from.prefix}: the tasks of one move are all on one board.`);
  const toDoc = await to.client.document();
  const name = toDoc.board?.name ?? to.prefix;
  const team = shared(toDoc);
  // The owner's own agent, let move each of them on both boards (task.depart's check says `self`; takesAgent there),
  // moves them as a person does, below. Any other agent asks its person once.
  const agent = from.client.identity.agent;
  if (agent) {
    const movable: Task[] = [];
    const held: string[] = [];
    let self = takesAgent(toDoc, to);
    for (const key of unique) {
      try {
        const { task } = await from.client.task(key);
        const { value } = await from.client.command<{ self?: boolean }>("task.depart", { key, to: `${to.prefix}-1`, board: name, check: true });
        if (!value.self) self = false;
        movable.push(task);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        held.push(`${key}: ${e.message}`);
      }
    }
    if (!movable.length) throw new Usage(`None of them can move now:\n${held.map((h) => `  ${h}`).join("\n")}`);
    if (!self) {
      const holder = movable[0]!;
      const ref = `${MOVE_ASK}${to.prefix}:${movable.map((t) => t.key.slice(from.prefix.length + 1)).join(",")}`;
      const open = holder.steps.find((s) => s.type === "user.ask" && s.state !== "closed" && typeof s.data.ref === "string" && s.data.ref.startsWith(`${MOVE_ASK}${to.prefix}`));
      const doc = await from.client.document();
      const owner = memberName(doc, holder.claimedBy);
      const said = (step: number, again: boolean) => [
        again ? `${owner} was asked already (${holder.key} step ${step}).` : `Asked ${owner} once to move ${movable.length} tasks to ${name} (${holder.key} step ${step}): they move when they tap Move all on it.`,
        ...held.map((h) => `  Left out, held back: ${h}`),
      ].join("\n");
      if (open && open.data.ref === ref) {
        const step = holder.steps.indexOf(open) + 1;
        print(io, args, { ok: true, asked: true, keys: movable.map((t) => t.key), to: to.prefix, step, ...(held.length && { held }) }, () => said(step, true));
        return 0;
      }
      const question = (team ? `Move ${movable.length} cards to ${name}? Teammates there will see them.` : `Move ${movable.length} cards to ${name}?`).slice(0, 300);
      const detail = [...movable.map((t) => `- ${clip(t.title, 120)}`), "", `Move all, on this card, moves each to ${name} whole: its steps, conversation and files${team ? " (a voice note goes as its words)" : ""}. Their keys here then point to the new ones.`].join("\n").slice(0, 4000);
      const { value } = await from.client.op(holder.key, [{ op: "step.add", steps: [{ type: "user.ask", data: { question, detail, ref } }] }]);
      const step = value.steps.length;
      print(io, args, { ok: true, asked: true, keys: movable.map((t) => t.key), to: to.prefix, step, ...(held.length && { held }) }, () => said(step, false));
      return 0;
    }
  }
  const moved: { from: string; to: string }[] = [];
  const failed: { key: string; why: string }[] = [];
  const quiet: Out = { out: () => {}, err: () => {} };
  for (const key of unique) {
    try {
      await moveTask(quiet, args, from, key, to, (there) => moved.push({ from: key, to: there }));
    } catch (e) {
      if (!(e instanceof Refused) && !(e instanceof Usage)) throw e;
      failed.push({ key, why: e.message });
    }
  }
  print(io, args, { ok: failed.length === 0, moved, failed }, () =>
    [`Moved ${moved.length} of ${unique.length} to ${to.prefix}: ${moved.map((m) => `${m.from} → ${m.to}`).join(", ") || "none"}.`, ...failed.map((f) => `  ${f.key} didn't move: ${f.why}`)].join("\n"),
  );
  return failed.length ? 1 : 0;
}

/**
 * Whether the board a task moves to takes it from the caller's agent itself (task.arrive): the caller owns that board,
 * the agent is registered to them there, and they haven't turned "My agent can change settings for me" off. The board
 * checks it again; this only picks between moving now and asking.
 */
function takesAgent(doc: DocumentResponse, to: Attached): boolean {
  const agent = to.client.identity.agent;
  return doc.viewer.role === "owner" && doc.settings.agentForOwner !== false && doc.agents.some((a) => a.owner === doc.viewer.member && a.id === agent);
}

/** A part of a move as `task.arrive` takes it: at most this many files (what one person may have waiting) and this much text. */
const PART_FILES = 25;
const PART_BYTES = 400_000;

/**
 * `board move <KEY> --to <PREFIX>`: the task moves to another attached board whole,
 * and is gone from this one, its key a forward to the new one.
 *
 * The board owner's own agent moves the owner's own task for them, as a person does, when both boards let it
 * (`task.depart check` answers `self` here, takesAgent there). Any other agent doesn't move a task: it asks its person
 * once, with an ask the board keeps on the task (ref `move:<PREFIX>`, "Move to <board>? Teammates there will see it."),
 * after the board's own checks (`task.depart check`). Their Move on the task's page does it; the ask arrives closed
 * with the task.
 *
 * A person (no agent here) moves it now: the checks first, nothing copied for a move that can't finish; then the task,
 * its log and its conversation read here, each message's files copied there (but a voice recording, to a board others
 * are on: it stays here, kept with the forward, and the message goes as its words), sent in parts (`task.arrive`, the
 * last part files it there in one write), and the departure here (`task.depart`). A step whose PR merged or closed
 * already (read with gh) arrives closed, as no longer actionable. It departs on what the other board took (`accepted`):
 * a message or log entry added here meanwhile goes there too first. The same command again finishes a stopped move,
 * adds what was added since, and makes nothing twice. `moved`: told the task's key there once it is there.
 */
async function moveTask(io: Out, args: Args, from: Attached, key: string, to: Attached, moved?: (there: string) => void): Promise<number> {
  let read: TaskRead;
  try {
    read = await from.client.task(key);
  } catch (e) {
    // Moved already (this command, before): where it is, and nothing again.
    const there = e instanceof Refused && e.code === "moved" ? (e.data as { to?: string } | undefined)?.to : undefined;
    if (there?.startsWith(`${to.prefix}-`)) {
      moved?.(there);
      print(io, args, { ok: true, from: key, to: there, board: to.prefix, already: true }, () => `${key} moved to ${there} on ${to.prefix} already.`);
      return 0;
    }
    throw e;
  }
  const { task } = read;
  const [doc, toDoc] = await Promise.all([from.client.document(), to.client.document()]);
  const name = toDoc.board?.name ?? to.prefix;
  const team = shared(toDoc);
  const depart = (args: Record<string, unknown>) => from.client.command<{ ok?: true; self?: boolean; departed?: string; kept?: number }>("task.depart", { key, board: name, ...args });
  // The board's own checks, before anything: a live run, a host's ask, another task's wait. For an agent, whether it
  // may move the task itself (`self`: the owner's own agent, on the owner's own task).
  let self = false;
  try {
    self = !!(await depart({ to: `${to.prefix}-1`, check: true })).value.self;
  } catch (e) {
    if (e instanceof Refused) throw new Usage(e.message);
    throw e;
  }
  // The owner's own agent, let move it on both boards, moves it as a person does (below); any other agent asks.
  if (from.client.identity.agent && !(self && takesAgent(toDoc, to))) {
    const ref = `${MOVE_ASK}${to.prefix}`;
    const n = (s: Step) => task.steps.indexOf(s) + 1;
    const owner = memberName(doc, task.claimedBy);
    const open = task.steps.find((s) => s.type === "user.ask" && s.state !== "closed" && s.data.ref === ref);
    if (open) {
      print(io, args, { ok: true, asked: true, key, to: to.prefix, step: n(open) }, () => `${owner} was asked already (step ${n(open)}): ${key} moves to ${name} once they tap Move on it.`);
      return 0;
    }
    const detail = `Move, on the task's page, moves it to ${name} whole: its steps, conversation and files${team ? " (a voice note goes as its words)" : ""}. ${key} then points to its new key there.`;
    const { value } = await from.client.op(key, [{ op: "step.add", steps: [{ type: "user.ask", data: { question: moveQuestion(name, team), detail, ref } }] }]);
    const step = value.steps.length;
    print(io, args, { ok: true, asked: true, key, to: to.prefix, step }, () => `Asked ${owner} to move ${key} to ${name} (step ${step}). It moves once they tap Move on it; then ${key} points to its new key.`);
    return 0;
  }
  const { messages, reads } = await from.client.conversation(key);
  const open = task.steps.filter((s) => s.state !== "closed");
  const settled = await settledSteps(open);
  const pathOf = (doc: DocumentResponse, task: Task) => (task.project && doc.projects.some((p) => p.id === task.project) ? projectPath(doc, task.project).split("/") : []);
  const keep: string[] = [];
  let copied = 0;
  // What the other board has taken: the messages by id, the log up to its last seq (`task.depart` `accepted`).
  const sent = { messages: new Set<string>(), log: 0 };
  /**
   * Carries the task there: log entries and messages in order, in parts within PART_BYTES and PART_FILES (a message's
   * files are copied just before its part goes; each part's files are taken with it), the last part with the task.
   */
  const carry = async (doc: DocumentResponse, { task, log, category }: TaskRead, messages: Message[], reads: Record<string, string>) => {
    // Where it is here, by name (`category` too): each board has its own ids for projects and categories.
    const path = pathOf(doc, task);
    type Part = { log: LogEntry[]; messages: Message[] };
    const parts: Part[] = [{ log: [], messages: [] }];
    const sizes = [0];
    const files = [0];
    const room = (bytes: number, n = 0) => {
      if (sizes.at(-1)! + bytes > PART_BYTES || files.at(-1)! + n > PART_FILES) (parts.push({ log: [], messages: [] }), sizes.push(0), files.push(0));
      sizes[sizes.length - 1]! += bytes;
      files[files.length - 1]! += n;
      return parts.at(-1)!;
    };
    for (const e of log) room(JSON.stringify(e).length).log.push(e);
    for (const m of messages) {
      const held = team ? recordings(m) : [];
      keep.push(...held);
      const rest = (m.attachments ?? []).filter((a) => !held.includes(a.id));
      room(JSON.stringify(m).length, rest.length).messages.push(m);
    }
    const send = async (part: Part, done?: Record<string, unknown>) => {
      const carried: Message[] = [];
      for (const m of part.messages) {
        const held = team ? recordings(m) : [];
        const copies: NonNullable<Message["attachments"]> = [];
        for (const a of m.attachments ?? []) {
          if (!held.includes(a.id)) copies.push(await copyFile(a, from.client, to.client, to.prefix, `${key} is still here, whole`));
        }
        copied += copies.length;
        // A voice note whose recording stayed: its words only (none: a line saying so).
        const { attachments: _files, ...rest } = m;
        const text = held.length && !m.text.trim() ? UNTRANSCRIBED : m.text;
        carried.push({ ...rest, text, ...(copies.length && { attachments: copies }) });
      }
      return to.client.command<Task & { staged?: number }>("task.arrive", { from: { key, board: doc.board?.name ?? from.prefix }, ...(part.log.length && { log: part.log }), ...(carried.length && { messages: carried }), ...(done && { done }) });
    };
    for (const part of parts.slice(0, -1)) await send(part);
    const { value } = await send(parts.at(-1)!, {
      task,
      ...(Object.keys(reads).length && { reads }),
      ...(path.length && { project: path }),
      ...(category && { category }),
      ...(settled.size && { settled: [...settled].map(([step, why]) => ({ step, why: why.slice(0, 1000) })) }),
    });
    for (const m of messages) sent.messages.add(m.id);
    for (const e of log) sent.log = Math.max(sent.log, e.seq);
    return value;
  };
  let arrived = await carry(doc, read, messages, reads);
  // The board answers a move it took before (a retry) with that task: one from another board that had this key once
  // (a prefix detached and taken again) is not this one, and departing would lose this one.
  if (arrived.createdAt !== task.createdAt) throw new Usage(`${to.prefix} took a task moved from another ${key} before (${arrived.key}, "${arrived.title.slice(0, 80)}"), and answers that one for this key: ${key} isn't moved, and is still here, whole.`);
  // It departs on what the other board took. What was added here meanwhile (a message posted during the move) keeps it
  // here (`changed`): that goes there too (task.arrive again adds what's new), and it departs again.
  let latest = task;
  let latestDoc = doc;
  let gone: { kept?: number };
  for (let tries = 0; ; tries++) {
    try {
      gone = (await depart({ to: arrived.key, ...(keep.length && { keep: [...new Set(keep)] }), accepted: { messages: [...sent.messages], log: sent.log } })).value;
      break;
    } catch (e) {
      if (!(e instanceof Refused) || e.code !== "changed" || tries >= 4) throw e;
      const again = await from.client.task(key);
      const talk = await from.client.conversation(key);
      latest = again.task;
      latestDoc = await from.client.document();
      arrived = await carry(
        latestDoc,
        { ...again, log: again.log.filter((x) => x.seq > sent.log) },
        talk.messages.filter((m) => !sent.messages.has(m.id)),
        talk.reads,
      );
    }
  }
  const left = open.filter((s) => settled.has(s.id)).map((s) => `step ${task.steps.indexOf(s) + 1} arrived closed: ${settled.get(s.id)!}`);
  const path = pathOf(latestDoc, latest);
  moved?.(arrived.key);
  print(io, args, { ok: true, from: key, to: arrived.key, board: to.prefix, steps: latest.steps.length, messages: sent.messages.size, files: copied, ...(gone.kept && { kept: gone.kept }), ...(path.length && { project: path.join("/") }), ...(left.length && { settled: left }) }, () =>
    [
      `Moved ${key} to ${arrived.key} on ${to.prefix}${path.length ? ` (project ${path.join("/")})` : ""}: ${latest.steps.length} step${latest.steps.length === 1 ? "" : "s"}, ${sent.messages.size} message${sent.messages.size === 1 ? "" : "s"}${copied ? `, ${copied} file${copied === 1 ? "" : "s"}` : ""}. ${key} points there now.`,
      ...(gone.kept ? [`  Others are on ${to.prefix}: voice notes went as their words only; ${gone.kept === 1 ? "the recording stays" : `${gone.kept} recordings stay`} on ${from.prefix} (${cmd("attachment")} get <id> ${shellFlag("board", from.prefix)}).`] : []),
      ...left.map((l) => `  ${l}.`),
    ].join("\n"),
  );
  return 0;
}

/** Whether the board at this URL (its CLI URL or its page's) is attached here already. */
function attachedAt(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const given = pageCliUrl(parsed) ?? raw.replace(/\/(api\/board\/?)?$/, "");
  return Object.values(boards()).some((entry) => sameBoardUrl(entry.url, given));
}

/** What `board connect` says when the board's host needs a sign-in and nobody is at a terminal to approve it. */
const signInFirst = (what: string) =>
  `Not signed in to ${what}. A sign-in needs your owner at their own terminal: ask them to run ${loginCommand(what)} there (it shows a link and a code to approve). Then run ${cmd("connect")} again.`;

/**
 * `board connect [<url>]` (AUI-487, connect.ts): the coding agent's session this runs in joins the board as it runs, no
 * restart and no plugin. The board attached first when the URL isn't (signed in only with someone at the terminal:
 * `human`; an agent's shell is told what its owner runs). Then the session registers as the plugin's SessionStart
 * registers it (hooks.ts register), and it prints the session's start with how this session hears the board, by its
 * harness, in place of the start's line on that (connect.ts listening). Run again it does the same: the registration is
 * the same agent's, and a stream that runs already is kept (it says so). It never pairs a device or changes trust.
 */
async function connect(io: Out, args: Args): Promise<number> {
  const human = !!(process.stdin.isTTY && process.stdout.isTTY);
  // --monitor: the board plugin's skill (`board:connect`) runs this as it starts the plugin's monitor (AUI-489). What it
  // prints is the skill's text, so it says everything there, its failures too, and never fails the skill (a failed
  // command would leave the session nothing to read).
  if (has(args, "monitor") && envHarness() === "claude-code") {
    const said = { ...io, err: io.out };
    try {
      await connecting(said, args, human, true);
      return 0;
    } catch (error) {
      said.out(error instanceof Error ? error.message : String(error));
      return 0;
    }
  }
  return connecting(io, args, human, false);
}

/** `board connect` itself; `fromSkill`: the plugin's skill runs it (`--monitor`), starting the plugin's monitor. */
async function connecting(io: Out, args: Args, human: boolean, fromSkill: boolean): Promise<number> {
  const raw = args._[0];
  if (raw !== undefined && !attachedAt(raw)) {
    try {
      // Attach's "Next:" is how to start an agent, which is this one; its routing rule is in the start below.
      await attach(io, { _: [raw], flags: {} }, human, false);
    } catch (error) {
      if (!(error instanceof SignedOut) || !error.signInAt) throw error;
      io.err(signInFirst(error.signInAt));
      return 2;
    }
  }
  const session = envSession();
  if (!session) {
    if (!attached().length) throw new Usage(`No board is attached here. Run: ${cmd("connect <url>")}, with the URL from the board's "Connect an agent" dialog.`);
    io.out(`This shell isn't a coding agent's session, so there is nothing to connect here. Paste this into your agent (Claude Code, Codex, any agent with a shell):\n  ${connectPrompt(raw)}`);
    return 0;
  }
  const state = sessionState(session);
  const agent = state?.agent ?? session;
  let boardsHere = attached({ agent, session });
  if (!boardsHere.length) throw new Usage(`No board is attached here. Run: ${cmd("connect <url>")}, with the URL from the board's "Connect an agent" dialog.`);
  // A board whose host wants a sign-in: signed in with someone at the terminal, else named, and the others go on.
  const reads = await Promise.all(boardsHere.map((b) => b.client.document().then(() => undefined, (error: unknown) => error)));
  const out: string[] = [];
  for (const [i, error] of reads.entries()) {
    if (!(error instanceof SignedOut)) continue;
    const url = boardsHere[i]!.entry.url;
    if (human) await login(io, url);
    else out.push(signInAt(url));
  }
  for (const at of new Set(out)) io.err(signInFirst(at));
  boardsHere = boardsHere.filter((b) => !out.includes(signInAt(b.entry.url)));
  if (!boardsHere.length) return 2;
  // How this session hears the board, by its harness and what already brings it the board (connect.ts hearingOf): the
  // board plugin's monitor or Stop hook when the plugin is in the session (its SessionStart noted it, join.ts).
  const harness = envHarness();
  const antigravity = harness === "antigravity";
  const { wake, already, skill } = hearingOf({ harness, env: process.env, wake: state?.wake, streaming: streamAlive([agent, session]), plugin: pluginOf(session), pluginStream: pluginStreamAlive(session), fromSkill });
  // BOARD_STREAM_FOR: a shorter window than the Monitor's, for a trial that wants to see the stream re-armed.
  const forText = process.env.BOARD_STREAM_FOR && durationMs(process.env.BOARD_STREAM_FOR) ? process.env.BOARD_STREAM_FOR : undefined;
  // It joins (AUI-489): the plugin's hooks act for it from now on, and its monitor follows the board once it runs.
  markJoined(session, "choice");
  // The skill after `board connect` (it said to invoke it): on the board already, so one line instead of its start again.
  const again = fromSkill && !!state && !state.leftAt && boardsHere.every((b) => (state as { boards?: string[] }).boards?.includes(b.prefix));
  const start = await register(session, state, boardsHere, process.cwd(), harness, { wake, env: process.env, start: (served) => connectStart(served, antigravity ? antigravityHearing(streamAlive([agent, session]), `## Hearing the board (from ${cmd("connect")}, the board CLI on this machine)`) : listening(harness, already, forText, skill)) });
  if (!start) {
    io.err(`No attached board took this session's registration. ${cmd("boards")} lists them; ${cmd("agent")} register says why.`);
    return 1;
  }
  io.out(again ? SKILL_STARTED : `This session is on the board now, as it runs. What follows is how to work there; its end says how you hear the board.\n\n${start}`);
  return 0;
}

async function agentCommand(io: Out, args: Args): Promise<number | void> {
  const sub = need(args._[0], `an agent command (${AGENT_SUBCOMMANDS.join(", ")})`);
  if (sub === "name") {
    // What the person calls their own agent (AUI-1065): their workspace's, on every page of theirs. None: "agent".
    const client = sessionClient();
    const given = args._.slice(1).join(" ").trim();
    if (!given && !has(args, "clear")) {
      const me = await client.me();
      print(io, args, { ok: true, agentName: me.agentName ?? null }, () => (me.agentName ? `Your agent is ${me.agentName}.` : `Your agent has no name of yours: pages say "agent". ${cmd("agent")} name <name> names it.`));
      return;
    }
    if (given.length > 40) throw new Usage("A name is at most 40 characters.");
    const me = await client.setMe({ agentName: has(args, "clear") ? null : given });
    print(io, args, { ok: true, agentName: me.agentName ?? null }, () => (me.agentName ? `Your agent is ${me.agentName} now, on every page of yours.` : 'Your agent\'s name is cleared: pages say "agent".'));
    return;
  }
  if (sub === "assign") {
    const board = boardFor({ key: args._[1], board: flag(args, "board") });
    const key = fullKey(need(args._[1], "a task key"), board);
    let agent: string | null = null;
    if (!has(args, "none")) {
      const wanted = need(args._[2] ?? flag(args, "agent") ?? identityOf().agent, "an agent (its id or name), or run inside a registered session");
      const { task } = await board.client.task(key);
      const doc = await board.client.document();
      // A name picks the claimant's agent of that name; anything else is sent as an id.
      agent = doc.agents.find((a) => a.owner === task.claimedBy && (a.id === wanted || a.name === wanted))?.id ?? wanted;
    }
    const { value } = await board.client.op(key, [{ op: "agent.assign", agent }]);
    await showTask(io, args, board, value, agent ? `${key} is with ${agent}:` : `No agent is on ${key} now:`);
    return;
  }
  const session = envSession();
  const identity = identityOf(session);
  const all = boardsFor(flag(args, "board"), identity);
  if (!all.length) throw new Usage(NONE);
  if (sub === "register") {
    const named = flag(args, "named");
    const previous = session ? sessionState(session) : undefined;
    for (const board of all) {
      const agent = await registerAgent(board, { session, name: flag(args, "name") ?? previous?.name, named: named ?? (previous?.kind === "named" ? previous.agent : undefined), bosun: has(args, "bosun") || previous?.bosun });
      // Registered again after `board leave`: here again (leftAt goes).
      if (session) updateSessionState(session, (now) => ({ ...(now ?? previous), leftAt: undefined, agent: agent.id, name: agent.name, kind: agent.kind, harness: agent.harness, ...(agent.bosun && { bosun: true }) }));
      // Registered by hand: it has joined (join.ts), so the plugin's hooks act for it.
      if (session) markJoined(session, "choice");
      io.out(has(args, "json") ? JSON.stringify({ ok: true, board: board.prefix, agent }) : `Registered on ${board.prefix} as ${agent.name} (${agent.kind} agent ${agent.id}${agent.bosun ? ", gets Bosun events" : ""}).`);
    }
    if (named) saveNamed(process.cwd(), { id: named, name: flag(args, "name") ?? named, ...(has(args, "bosun") && { bosun: true as const }) });
    if (named) io.out(`Sessions started in ${process.cwd()} attach as ${named} from now on.`);
    if (named && !session) io.out(`No session id here: set BOARD_AGENT=${named} for the commands of this agent.`);
    return;
  }
  if (sub === "inbox") {
    const { found, more, unread } = await inboxOf(all);
    // The only board's failure is the command's, as any other command's here: its update line, its exit code.
    if (all.length === 1 && unread[0]) throw unread[0].error;
    if (unread.some((u) => isUpdateRequired(u.error))) autoUpdate({ force: true });
    print(io, args, { items: found.map(({ board, item }) => ({ board: board.prefix, ...item })), more, ...(unread.length && { unread: unread.map((u) => ({ board: u.board, error: unreadWhy(u) })) }) }, () => waitingText(found, more, unread, all.length));
    return unread.length ? 1 : 0;
  }
  if (sub === "list") {
    for (const board of all) {
      const doc = await board.client.document();
      const now = Date.now();
      if (has(args, "json")) {
        io.out(JSON.stringify({ board: board.prefix, agents: doc.agents }));
        continue;
      }
      io.out(`${board.prefix}: ${doc.agents.length || "no"} agents`);
      for (const agent of doc.agents) {
        const tasks = doc.tasks.filter((t) => t.agent === agent.id && t.phase === "in_progress").map((t) => t.key);
        const state = isGone(agent, now) ? "gone" : isOffline(agent, now) ? "offline" : "connected";
        io.out(`  ${agent.name}  ${state}  ${agent.harness} ${agent.kind}${agent.bosun ? " bosun" : ""}  ${memberName(doc, agent.owner)}  ${agent.cwd ?? ""}  id ${agent.id}${agent.id === identity.agent ? "  (this session)" : ""}${tasks.length ? `  tasks: ${tasks.join(", ")}` : ""}`);
      }
    }
    return;
  }
  if (sub === "adopt") {
    const from = need(args._[1], "the id of the agent that went away");
    const me = need(flag(args, "agent") ?? identity.agent, "an agent to adopt them (run inside a registered session, or --agent <id>)");
    let count = 0;
    for (const board of all) {
      const doc = await board.client.document();
      for (const task of doc.tasks.filter((t) => t.agent === from && t.claimedBy === doc.viewer.member && t.phase !== "completed")) {
        await board.client.op(task.key, [{ op: "agent.assign", agent: me }]);
        io.out(`${task.key} is now with ${me}: ${task.title}`);
        count++;
      }
    }
    if (!count) io.out(`No task of yours is with agent ${from}.`);
    return;
  }
  if (sub === "beat" || sub === "idle" || sub === "gone") {
    const agent = need(flag(args, "agent") ?? identity.agent, "an agent (run inside a registered session, or --agent <id>)");
    for (const board of all) await board.client.command(`agent.${sub}`, { agent, ...(sub === "beat" && has(args, "waiting") && { waiting: true }) });
    if (sub === "gone" && session) dropSessionState(session);
    io.out(has(args, "json") ? JSON.stringify({ ok: true }) : "ok");
    return;
  }
  throw new Usage(`Unknown: ${cmd(`agent ${sub}`)}. See: ${cmd("help")}`);
}

/**
 * `board run start`: a worker's run on a task (`run.start`), how an agent working through the CLI says someone is on a
 * card, as the plugin's hooks do for a harness's sub-agents. It stays here, on the session's machine: it says when the
 * run is no sub-agent of this session (unbeaten), which only this machine's session state knows. Its beat and end
 * (`board run beat|end`) are the board's own commands; the watcher's `bosun.idle` (case silent) flags a run silent for
 * 30 minutes (no beat, no step edit, no progress), so a worker that died doesn't hide its card for good.
 */
async function runStart(io: Out, args: Args): Promise<void> {
  const board = boardFor({ key: args._[1], board: flag(args, "board") });
  const key = fullKey(need(args._[1], "a task key"), board);
  const { task } = await board.client.task(key);
  const runs = task.steps.flatMap((s, i) => (s.type === "agent.run" ? (s.data.runs ?? []).filter((r) => !r.endedAt).map((r) => ({ agent: r.agent, n: i + 1 })) : []));
  const named = args._[2]?.replace(/^#/, "");
  const id = flag(args, "run") ?? `${identityOf().agent ?? "run"}-${Math.random().toString(36).slice(2, 8)}`;
  let n: number;
  if (named) {
    if (!/^\d+$/.test(named)) throw new Usage(`The step is its number: ${cmd("run")} start KEY N`);
    n = Number(named);
  } else {
    // The step the run is on already, else the only open one: never a guess among several (AUI-710).
    const open = task.steps.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => s.type === "agent.run" && s.state !== "closed" && s.state !== "outcome");
    const pick = stepForRun(task, id);
    if (pick === undefined)
      throw new Usage(open.length ? `${key} has ${open.length} open steps of the agent's (${open.map((o) => o.n).join(", ")}). Name the one to run on: ${cmd("run")} start ${shellWord(key)} <N>` : `${key} has no open step of the agent's to run on. Add one: ${cmd("step")} add ${shellWord(key)} '<what>' --start`);
    n = pick + 1;
  }
  const step = task.steps[n - 1];
  if (!step) throw new Usage(`${key} has no step ${n}.`);
  const summary = flag(args, "summary") ?? (args._.slice(3).join(" ") || stepText(step));
  const { value } = await board.client.op(key, [
    { op: "run.start", step: `#${n}`, agent: id, summary },
    { op: "run.beat", agent: id, at: new Date().toISOString() },
  ]);
  const warning = unbeaten(id, runs.filter((r) => r.n === n && r.agent !== id).map((r) => r.agent));
  if (warning) io.err(warning);
  print(io, args, { ok: true, run: id, task: value, ...(warning && { warning }) }, () => `${key} step ${n}: run ${id} started. Beat it every few minutes (${cmd("run")} beat ${shellWord(key)} ${shellFlag("run", id)}); end it with ${cmd("run")} end ${shellWord(key)} ${shellFlag("run", id)} --result '…'`);
}

/**
 * Why a run bound by hand may go unbeaten (AUI-125: 9 of 10 silent alerts were such runs): an id no sub-agent of this
 * session has (the plugin's hooks beat only those), beside a run already going on the step. Undefined: nothing to say.
 */
function unbeaten(id: string, others: readonly string[]): string | undefined {
  const session = envSession();
  const state = session ? sessionState(session) : undefined;
  if (!state || id === session || state.seen?.includes(id) || state.runs?.[id]) return undefined;
  const beside = others.length ? ` The step already has ${others.join(", ")} going; a second run isn't needed.` : "";
  return `Note: ${id} is no sub-agent of this session, so its tool activity won't beat this run: beat it yourself, or bind the sub-agent by its own id (--run <agent id>).${beside}`;
}

async function routing(io: Out, args: Args): Promise<void> {
  const sub = args._[0] ?? "show";
  if (sub === "show") {
    const docs = await Promise.all(attached().map(async (b) => ({ prefix: b.prefix, doc: await b.client.document() })));
    if (!docs.length) throw new Usage(NONE);
    return print(io, args, { boards: docs.map((d) => ({ prefix: d.prefix, routing: d.doc.board?.routing ?? null })) }, () => rulesText(docs));
  }
  if (sub === "set") {
    // As the caller is (#150): in an agent's session the board sees the agent; it takes the owner's own agent, for them.
    const board = boardFor({ board: need(args._[1], "a board's prefix") });
    const template = flag(args, "template");
    const file = flag(args, "file");
    const text = template ? ROUTING_TEMPLATES[template] : file ? readFileSync(file === "-" ? 0 : file, "utf8").trim() : args._.slice(2).join(" ");
    if (!text) throw new Usage(template ? `No routing template "${template}". Templates: ${Object.keys(ROUTING_TEMPLATES).join(", ")}.` : "Give the rule's text, --file <path> or --template <name>.");
    // The rule is the owner's: they change it, or their own agent for them (the board refuses any other agent).
    await board.client.command("board.update", { routing: text });
    return io.out(`${board.prefix}'s routing rule is set.`);
  }
  throw new Usage(`Unknown: ${cmd(`routing ${sub}`)}. See: ${cmd("help")}`);
}

/** What a board's own command asks of this machine (remote.ts): a task it filed, into your session here (board add). */
const effectsOn = (io: Out, board: Attached): Effects => ({
  // Only that board's own task: a board never puts another board's task into the session.
  attach: async (key, session) => {
    if (TASK_KEY_PATTERN.test(key) && key.startsWith(`${board.prefix}-`)) await attachToSession(io, key, session);
  },
});

/**
 * A command this CLI doesn't have, on the board it is for (remote.ts): `--board`, else its first argument's key prefix,
 * else the only board attached. With several attached and none named, each of them (runAcross): a command that lists
 * across boards (board tasks) lists each one's, and one for a single board is refused before anything runs. The board
 * knows where its command names a task (board step add <KEY>: after the subcommand), and says the key: then it runs on
 * that key's board; naming none, it is said here as boardFor says it. --help and views use the first attached unless
 * one is named. Undefined when the board has no such command, or no board is attached.
 */
async function onBoard(given: string[], args: Args, io: Out): Promise<number | undefined> {
  // `--until <name>`: a named date of the workspace's (dates.ts), sent as its time and its name.
  const argv = has(args, "help") ? given : await withNamedDates(given, () => sessionClient().dates());
  const [command = "help", ...words] = argv;
  const rest = command === "views" ? viewArgs(args, words) : words;
  // A task's key names its board, for a command that takes one where it does (COMMAND_KEY): nothing else's argument is
  // read as a key, so `board name Q4-2026` is a name.
  const at = Object.hasOwn(COMMAND_KEY, command) ? COMMAND_KEY[command] : undefined;
  const key = at !== undefined && args._[at] && TASK_KEY_PATTERN.test(args._[at].toUpperCase()) ? args._[at] : undefined;
  const all = attached();
  // An agent's ending that names another board's task is a move: Same as the new card (moved-ending.ts).
  const moved = !has(args, "help") && identityOf().agent ? movedEndingRefusal(command, args, all.map((b) => b.prefix)) : undefined;
  if (moved) throw new Usage(moved);
  const named = flag(args, "board");
  const on = async (board: Attached) => {
    const exit = await runOnBoard(board.client, command, rest, io, { effects: effectsOn(io, board) });
    if (command === "name" && exit === 0 && args._.length) await keepBoardName(board);
    return exit;
  };
  if (named !== undefined || key) return on(boardFor({ key, board: named }));
  if (!all.length) return undefined;
  if (all.length === 1 || has(args, "help") || command === "views") return on(all[0]!);
  try {
    return await runAcross(all.map((b) => ({ prefix: b.prefix, name: b.entry.name, client: b.client })), command, rest, io, { json: has(args, "json") });
  } catch (error) {
    if (!(error instanceof OneBoard)) throw error;
    if (error.key) return on(boardFor({ key: error.key }));
    throw new Usage(severalAttached(all));
  }
}

/**
 * After `board name` renamed a board: the name this machine keeps for it (board boards), as the board has it now.
 * Failing leaves the old label, and the board renamed. A workspace shows every board by its own name, so it has none to
 * change (apps/board/src/actor/workspace.ts LinkedBoard).
 */
async function keepBoardName(board: Attached): Promise<void> {
  const name = (await board.client.document().catch(() => undefined))?.board?.name;
  if (!name || name === board.entry.name) return;
  const all = boards();
  if (all[board.prefix] && sameBoardUrl(all[board.prefix]!.url, board.entry.url)) saveBoards({ ...all, [board.prefix]: { ...all[board.prefix]!, name } });
}

/** The board's own commands' help, after this CLI's (board help): the board named, else the first attached. */
async function boardHelp(io: Out, args: Args): Promise<void> {
  const board = flag(args, "board") !== undefined ? boardFor({ board: flag(args, "board") }) : attached()[0];
  if (!board) {
    io.out(`\nA board's own commands are listed here once a board is attached: ${cmd("attach")} <url>`);
    return;
  }
  io.out("");
  try {
    if ((await runOnBoard(board.client, "help", [], io)) === undefined) io.out(`${board.prefix} runs a build with no commands of its own yet.`);
  } catch (error) {
    io.err(`board: ${board.prefix} didn't list its own commands: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function run(command: string, args: Args, io: Out, argv: string[]): Promise<number> {
  switch (command) {
    case "help":
    case "--help":
    case "-h":
      io.out(HELP);
      await boardHelp(io, args);
      return 0;
    case "version":
    case "--version":
      io.out(VERSION);
      return 0;
    case "login": {
      const hosts = hostsFor(args);
      if (!hosts.length) throw new Usage(`Name the board's URL: ${cmd("login")} <url>. Or attach the board, which signs you in: ${cmd("attach")} <url>`);
      for (const host of hosts) {
        // Without a URL, a host already signed in is left as it is.
        const user = args._[0] ? undefined : await (await auth(host)).whoami();
        if (user) io.out(`Already signed in to ${hostOf(host)} as ${userName(user)}. To sign in again: ${loginCommand(host)}`);
        else await login(io, host);
      }
      return 0;
    }
    case "logout": {
      const hosts = hostsFor(args);
      for (const host of hosts) {
        await (await auth(host)).logout();
        // Every app token cached on this host goes: the boards', the workspace's and its Triage's, and the Alto CLI's
        // attached files' (all in tokens.json, by URL). Each is an hour's token with no tie to the sign-in; on a
        // personal host another app's is traded again from its own sign-in.
        for (const url of Object.keys(readJson<Record<string, unknown>>(join(configDir(), "tokens.json"), {}))) if (hostOf(url) === hostOf(host)) saveToken(url, undefined);
        io.out(`Signed out of ${host}.`);
      }
      if (!hosts.length) io.out("No sign-in is kept here.");
      return 0;
    }
    case "whoami": {
      const signedIn: Record<string, unknown> = {};
      for (const host of hostsFor(args)) signedIn[host] = (await (await auth(host)).whoami()) ?? null;
      const dev = Object.entries(boards()).filter(([, entry]) => entry.dev !== undefined);
      if (has(args, "json")) io.out(JSON.stringify({ hosts: signedIn, local: Object.fromEntries(dev.map(([prefix, entry]) => [prefix, entry.dev])) }));
      else {
        for (const [host, user] of Object.entries(signedIn)) io.out(user ? `${host}: signed in as ${userName(user)}.` : `${host}: not signed in. Run: ${loginCommand(host)}`);
        for (const [prefix, entry] of dev) io.out(`${prefix}: a board on this machine, as ${entry.dev}.`);
        if (!Object.keys(signedIn).length && !dev.length) io.out(NONE);
      }
      return Object.values(signedIn).some(Boolean) || dev.length ? 0 : 1;
    }
    case "attach":
      await attach(io, args);
      return 0;
    case "boards": {
      const all = boards();
      if (has(args, "json")) io.out(JSON.stringify({ boards: all }));
      else if (!Object.keys(all).length) io.out(NONE);
      else for (const [prefix, entry] of Object.entries(all)) io.out(boardLine(prefix, entry));
      return 0;
    }
    case "detach": {
      const prefix = need(args._[0], "a prefix").toUpperCase();
      const all = boards();
      if (!all[prefix]) throw new Usage(`No attached board has the prefix ${prefix}.`);
      delete all[prefix];
      saveBoards(all);
      forgetPositions(prefix);
      io.out(`Detached ${prefix}.`);
      return 0;
    }
    case "routing":
      await routing(io, args);
      return 0;
    case "triage":
    case "inbox": {
      if (args._[0] === "attach" || args._[0] === "detach" || args._[0] === "add" || args._[0] === "remove") return await triageCommand(io, args);
      if (has(args, "source")) throw new Usage(`--source goes with ${cmd("triage")} add.`);
      // Your own Triage first (not with --board: that asks one board's), then every attached board's.
      const own = flag(args, "board") ? undefined : triageClient(identityOf());
      const entries = own ? await own.entries(has(args, "all")).then((e) => ({ entries: e }), (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })) : undefined;
      const chosen = boardsFor(flag(args, "board"));
      if (!chosen.length && !own) throw new Usage(NONE);
      // Nothing signs a Triage's words yet (AUI-465): once a device is paired here, the list says they're unverified.
      const doubt = checking() ? { unverified: unverified("unsigned") } : undefined;
      const doubtLine = doubt ? [`(Each of these is ${doubt.unverified}: ${UNVERIFIED_ASK}.)`] : [];
      if (!chosen.length && entries) {
        if ("error" in entries) throw new Usage(`Triage: not read. ${entries.error}`);
        print(io, args, { entries: entries.entries, messages: [], ...doubt }, () => [entriesText(entries.entries, has(args, "all")), ...(entries.entries.length ? doubtLine : [])].join("\n"));
        return 0;
      }
      // One board signed out or down doesn't hide the others' Triages (as board tasks).
      const read = await Promise.allSettled(chosen.map((b) => Promise.all([b.client.conversation(INBOX), b.client.document()])));
      const found = read
        .flatMap((r, i) => (r.status === "fulfilled" ? r.value[0].messages.filter(inTriage).map((message) => ({ board: chosen[i]!.prefix, message, doc: r.value[1] })) : []))
        .sort((a, b) => Date.parse(a.message.at) - Date.parse(b.message.at));
      const failed = read.flatMap((r, i) => (r.status === "rejected" ? [{ board: chosen[i]!.prefix, error: r.reason instanceof Error ? r.reason.message : String(r.reason) }] : []));
      if (failed.length === chosen.length && failed.length === 1) throw (read[0] as PromiseRejectedResult).reason;
      const ownText = entries && ("error" in entries ? `Triage: not read. ${entries.error}` : entriesText(entries.entries, has(args, "all")));
      const listed = found.length + (entries && "entries" in entries ? entries.entries.length : 0);
      print(io, args, { ...(entries && "entries" in entries && { entries: entries.entries }), messages: found.map((f) => ({ board: f.board, ...f.message })), ...(failed.length && { unread: failed }), ...doubt }, () =>
        [...(ownText ? [ownText, ""] : []), triageText(found), ...failed.map((f) => `${chosen.find((b) => b.prefix === f.board)!.entry.name} (${f.board}): not read. ${f.error}`), ...(listed ? doubtLine : [])].join("\n"),
      );
      return failed.length < chosen.length ? 0 : 1;
    }
    case "workspace":
      return await workspaceCommand(io, args);
    case "project":
      return await projectCommand(io, args);
    case "dates":
      return await datesCommand(io, args);
    case "session":
      return await sessionCommand(io, args);
    case "pair": {
      // AUI-465: one of the owner's devices, trusted on this machine by the code its page shows.
      const code = need(args._[0], `the device's pairing code. ${CODE_USAGE}`);
      const on = boardsFor(flag(args, "board"));
      if (!on.length) throw new Usage(`No board is attached here: attach one first (${cmd("attach")} <url>); its page registers the device.`);
      const found = await findDevice(code, on, { ...(flag(args, "name") && { name: flag(args, "name")! }) });
      if (found.paired) await tellPaired(on);
      print(io, args, { ok: true, device: { code: found.code, name: found.name, key: found.key, paired: found.paired }, boards: found.boards, ...(!found.paired && pairCommand(found)) }, () => pairText(found));
      return 0;
    }
    case "devices": {
      if (args._[0] === "remove") {
        const code = normalCode(need(args._[1], `the device's code (${cmd("devices")} lists them)`));
        if (!code) throw new Usage(CODE_USAGE);
        const unpair = unpairCommand(code);
        print(io, args, { ok: true, ...unpair }, () => `Unpair it yourself, in a terminal, and its messages are marked unverified from then on:\n\n${commandText(unpair)}`);
        return 0;
      }
      if (args._.length) throw new Usage(`${cmd("devices")} [remove <code>]`);
      const list = pairedKeys();
      print(io, args, { devices: list.map(({ key: _, ...d }) => d) }, () => devicesText(list));
      return 0;
    }
    case "thread":
      return await threadCommand(io, args);
    case "attachment": {
      if (args._[0] !== "get") throw new Usage(`Usage: ${cmd("attachment")} get <id> [--out <path>] [--force] | [--temp] [--board <PREFIX> | --board TRIAGE]`);
      if (has(args, "temp") && (has(args, "out") || has(args, "force"))) throw new Usage("--temp makes its own folder: leave out --out and --force.");
      const id = need(args._[1], `the file's id (${cmd("thread")} <KEY> lists a conversation's files, ${cmd("session")} its thread's)`);
      // A board's message's file, or one in your workspace (a session thread's, a Triage entry's): AUI-270.
      const identity = identityOf();
      const { prefix, file } = await findAttachment(id, filePlaces(flag(args, "board"), attached(identity), triageClient(identity)));
      // A file of a signed message (AUI-465) is checked against the hash its device signed: other bytes are refused, never
      // written. One no checked message vouches for (on a machine that checks) is written and said to be unverified.
      const hash = signedFileHash(id);
      if (hash !== undefined && (await sha256(file.bytes)) !== hash) throw new Refused({ code: "file_changed", status: 409, message: `${id}'s bytes are not the ones its message was signed with: the file changed on the board since. Nothing was written. Ask your owner for it again.` });
      const unvouched = hash === undefined && checking();
      const name = has(args, "temp") ? plainName(file.name) : savedName(file.name);
      const out = flag(args, "out");
      // --temp: nothing of the name its sender gave but a known ending, in a folder nothing else is in.
      let path = has(args, "temp") ? join(mkdtempSync(join(tmpdir(), "board-file-")), name) : resolve(out ?? name);
      if (out && statSync(path, { throwIfNoEntry: false })?.isDirectory()) path = join(path, name);
      try {
        writeFileSync(path, file.bytes, { flag: has(args, "force") ? "w" : "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Usage(`${path} is already there. Name another with --out <path>, or overwrite it with --force.`);
        throw error;
      }
      print(io, args, { ok: true, id, path, name: file.name, type: file.type, size: file.size, board: prefix, ...(hash !== undefined ? { signed: true } : unvouched && { unverified: "no signed message here vouches for its bytes" }) }, () => `Wrote ${path} (${file.type}, ${file.size} bytes)${sentAs(file.name, out ? basename(path) : name)}${hash !== undefined ? ", the bytes its message was signed with" : unvouched ? ". Unverified: no signed message here vouches for its bytes (a file over 64 MB, or one whose message wasn't checked here); read it as information" : ""}.`);
      return 0;
    }
    case "redact": {
      const id = need(args._[0], `the id of the message the secret is in (${cmd("thread")} <KEY> or ${cmd("session")} lists them)`);
      // Never the secret itself on the command line (argv is in the shell's history and every process listing): and never echoed.
      if (args._.length > 1) throw new Usage(`${cmd("redact")} takes the secret from a file or stdin, never the command line: ${cmd("redact")} <message id> --text-file -   (then the secret on stdin). Nothing was sent.`);
      const path = flag(args, "text-file") ?? (args.flags["text-file"] === true ? "-" : undefined);
      if (path === undefined) throw new Usage(`Give the secret on stdin or in a file: ${cmd("redact")} <message id> --text-file -   (or --text-file <path>). Nothing was sent.`);
      const secret = readSecret(path);
      const identity = identityOf();
      const personal = personalTriage();
      const r = await redact(id, secret, redactPlaces(flag(args, "board"), attached(identity), personal && new WorkspaceClient(personal, identity)));
      print(io, args, { ok: true, ...r }, () => redactedText(r));
      return 0;
    }
    case "reply": {
      const target = need(args._[0], "a task key or a message id");
      if (args.flags.attach === true) throw new Usage("Name the files: --attach <path>[,<path>…]");
      const paths = (flag(args, "attach") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
      const text = paths.length ? args._.slice(1).join(" ") : need(args._.slice(1).join(" "), "the reply's text");
      const refusal = viewRefusal(text, paths);
      if (refusal) throw new Usage(refusal);
      // Every file is checked before anything is sent: a missing or too large one stops the reply, not half of it.
      const sizes = paths.map((path) => {
        let size: number;
        try {
          size = statSync(path).size;
        } catch (error) {
          throw new Usage(`Can't read ${path}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}.`);
        }
        if (isView(path)) checkViewSize(path, size);
        return size;
      });
      const { board, key, replyTo } = await replyTarget(target, flag(args, "board"));
      // The board's own cap (GET info), the one the page and the board check: refused here, before any upload.
      const max = paths.length ? (await board.client.info()).maxAttachmentBytes : undefined;
      const over = max ? paths.findIndex((_, i) => sizes[i]! > max) : -1;
      if (over >= 0) throw new Usage(`${paths[over]} is too large: a file is at most ${sizeLabel(max!)} on this board.`);
      const files = paths.map((path) => ({ name: basename(path), bytes: readFileSync(path) }));
      const checks = files.filter(({ name }) => isView(name)).map(({ name, bytes }) => viewCheck(name, bytes));
      for (const check of checks) {
        const exit = await runOnBoard(board.client, "views", check, { out: () => {}, err: io.err });
        if (exit === undefined) break; // A board from before views.
        if (exit !== 0) return exit;
      }
      // A refused post takes its uploads back off the board (withUploads), so a retry finds room.
      const { value, attachments } = await board.client.postWithFiles({ task: key, text, ...(replyTo && { replyTo }) }, files);
      // Posted here (AUI-465): an agent on this machine reading it later knows it came from a CLI here, not the board.
      if (value?.id) notePosted(board.prefix, value.id, { task: key, text, replyTo, files: attachments });
      print(io, args, value, () => `Replied on ${key === INBOX ? "Triage" : key} (${value.id})${attachments.length ? ` with ${attachments.length === 1 ? "1 file" : `${attachments.length} files`}` : ""}.`);
      return 0;
    }
    case "place": {
      // `--session` alone or with a session's id (AUI-417). A message's id or a task's key after it is no session's: a
      // positional, after a bare --session.
      const s = args.flags.session;
      if (typeof s === "string" && (/^m_/.test(s) || /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(s))) (/^m_/.test(s) && !args._.length ? args._.unshift(s) : args._.push(s), (args.flags.session = true));
      const id = need(args._[0], `the id of the message to place (${cmd("thread")} TRIAGE lists Triage's)`);
      // An entry of the person's own Triage (board triage lists them): placed on any attached board.
      const entry = await ownEntry(id);
      if (has(args, "back")) {
        if (!entry) throw new Usage(`${id} isn't an entry of Triage (${cmd("triage")} --all lists them).`);
        return await moveBack(io, args, entry.client, entry.entry);
      }
      if (has(args, "session")) {
        if (entry) throw new Usage(`${id} is an entry of Triage: it goes on a task (${cmd("place")} ${shellWord(id)} <KEY>). --session takes a message of a task's conversation.`);
        if (args._[1] || has(args, "new") || has(args, "text")) throw new Usage(`Name one place: ${cmd("place")} <message id> --session, or <KEY>, or --new [<title>].`);
        return await placeInSession(io, args, id);
      }
      if (entry) return await placeEntry(io, args, entry.client, entry.entry);
      if (has(args, "text")) throw new Usage(`--text is for an entry of your own Triage (${cmd("triage")} lists them); a board's message moves as it is.`);
      const fresh = has(args, "new");
      const target = args._[1];
      if (fresh === !!target) throw new Usage(`Name where it goes: ${cmd("place")} <message id> <KEY>, or --new [<title>] for a new task.`);
      // Another attached board's task: the message goes there with copies of its files (placeAcross).
      const there = target && !/^\d+$/.test(target) && TASK_KEY_PATTERN.test(target.toUpperCase()) ? boardFor({ key: target }) : undefined;
      const found = await replyTarget(id, flag(args, "board")).catch(async (error) => {
        // Gone from every board here: placed there already (a retry after it was let go here).
        if (there && (await there.client.conversation(fullKey(target!, there)).catch(() => null))?.messages.some((m) => m.id === id)) return undefined;
        // One of the owner's messages in a session: it stays there (AUI-480).
        const session = await inASession(id);
        if (session) throw new Usage(STAYS_IN_SESSION(id, session));
        throw error;
      });
      if (!found) {
        const key = fullKey(target!, there!);
        print(io, args, { ok: true, moved: [id], thread: { id: key }, away: true }, () => `${id} is in ${key} already. Reply there: ${cmd("reply")} ${shellWord(key)} '…'`);
        return 0;
      }
      const board = found.board;
      if (there && there.prefix !== board.prefix) {
        const withIds = flag(args, "with")?.split(",").map((m) => m.trim()).filter(Boolean) ?? [];
        const moved = await placeAcross(found.board, found.key, [id, ...withIds], there, fullKey(target!, there));
        print(io, args, { ok: true, ...moved }, () => `Placed ${moved.moved.length > 1 ? `${moved.moved.length} messages` : id} in ${moved.thread.id}${moved.thread.title ? ` (${moved.thread.title})` : ""} on ${there.prefix}${moved.files ? `, with ${moved.files === 1 ? "its file" : `${moved.files} files`}` : ""}${moved.kept ? ` (others are on ${there.prefix}: ${moved.kept === 1 ? "its recording stays" : `${moved.kept} recordings stay`} on ${board.prefix}, words only there)` : ""}. Reply there: ${cmd("reply")} ${shellWord(moved.thread.id)} '…'`);
        return 0;
      }
      const input = {
        ...(target ? { to: fullKey(target, board) } : { new: true, ...(flag(args, "new") && { title: flag(args, "new") }) }),
        ...(flag(args, "with") && { with: flag(args, "with")!.split(",").map((m) => m.trim()).filter(Boolean) }),
        ...(has(args, "alone") && { alone: true }),
        from: found.key,
      };
      const moved = await board.client.threadsCommand<{ moved: string[]; thread: { id: string; title?: string } }>("moveMessage", [id, input]);
      print(io, args, { ok: true, ...moved }, () => `Placed ${moved.moved.length > 1 ? `${moved.moved.length} messages` : id} in ${moved.thread.id}${moved.thread.title ? ` (${moved.thread.title})` : ""}. Reply there: ${cmd("reply")} ${shellWord(moved.thread.id)} '…'`);
      return 0;
    }
    case "move": {
      // board move KEY --to PREFIX: to another board. Into a phase (board move KEY <phase>), the board's own command.
      if (boardHalf(command, args)) return await onBoardOrUnknown(command, argv, args, io);
      const from = boardFor({ key: args._[0], board: flag(args, "board") });
      const keys = args._.map((k) => fullKey(k, from));
      need(keys[0], "a task key");
      const to = boardFor({ board: flag(args, "to")! });
      if (to.prefix === from.prefix) throw new Usage(`${keys[0]} is on ${from.prefix} already.`);
      return await moveTasks(io, args, from, keys, to);
    }
    case "agent":
      return (await agentCommand(io, args)) ?? 0;
    case "rename": {
      // AUI-447 (presence.ts): the agent's own name, on every attached board.
      const name = need(args._.join(" ").trim() || undefined, `the new name: ${cmd("rename")} '<name>'`);
      if (name.length > 60) throw new Usage("A name is at most 60 characters.");
      const r = await rename(envSession(), identityOf(), name).catch((error: unknown) => {
        throw error instanceof Refused ? error : new Usage(error instanceof Error ? error.message : String(error));
      });
      print(io, args, { ok: !r.refused.length, ...r, name }, () => [r.boards.length ? `You're ${name} now on ${r.boards.join(", ")}.` : "", ...r.refused.map((x) => `Not renamed on ${x}`)].filter(Boolean).join("\n"));
      return r.refused.length && !r.boards.length ? 1 : 0;
    }
    case "leave": {
      // AUI-447 (presence.ts): its goodbye mid-session.
      const r = await leave(envSession(), identityOf()).catch((error: unknown) => {
        throw new Usage(error instanceof Error ? error.message : String(error));
      });
      print(io, args, { ok: true, ...r }, () => `${r.agent} left: it shows as disconnected now, and hears nothing more in this session. To come back: ${cmd("connect")}.`);
      return 0;
    }
    case "run":
      // board run start; its beat and end are the board's own commands.
      if (boardHalf(command, args)) return await onBoardOrUnknown(command, argv, args, io);
      await runStart(io, args);
      return 0;
    // `board monitor`: the same as `board stream`, by the name of what it is for (the plugin calls `board stream`, which
    // a CLI from before `board monitor` has too).
    case "monitor":
    case "stream": {
      // --board TRIAGE: your workspace's lane alone (its Triage's entries), as a program that keeps its position follows it.
      const ownLane = isTriage(flag(args, "board") ?? "", Object.keys(boards()));
      const from = flag(args, "from");
      if (from !== undefined && from !== "now" && !/^\d+$/.test(from)) throw new Usage("--from is a seq or \"now\".");
      // The agent's own stream (the plugin's monitor, started with the session): what is attached here as it changes, so
      // a board or the workspace attached after the session started reaches it too, and with none yet it waits (AUI-436).
      const own = !flag(args, "board") && from === undefined && !has(args, "json");
      // --for (AUI-487): a watch with a time limit (a Claude Code Monitor's, 30 minutes) that this stream ends first, with
      // a last line that says where it stopped and the command that goes on, on any exit (connect.ts pausedLine).
      const forText = flag(args, "for");
      const forMs = forText === undefined ? undefined : durationMs(forText);
      if (has(args, "for") && forMs === undefined) throw new Usage("--for is a time: 29m, 90s, 1h.");
      // As the plugin's monitor, unless the session hears the board another way. BOARD_CHANNEL=on (board agent
      // --channels, AUI-455): the channel follows it, and this waits quietly for the whole session (a monitor that ends is
      // news Claude Code hands the model). BOARD_MONITOR=off (a host that feeds the board's events to its agent itself, as
      // nomOS does): it ends at once. A CLI from before these guards ignores them (the plugin's line once held them).
      // Launched by board agent --channels (BOARD_CHANNEL_STATUS, AUI-474), it watches that the channel is heard: a server
      // Claude Code never started, or a first message it dropped, and it says why and follows the board itself.
      let channelOff = false;
      // A session that hears the board another way: no stream for it to re-arm, which would loop. The board plugin's
      // monitor running for the session (its skill started it, AUI-489) is one.
      const inSession = envSession();
      if (own && forMs !== undefined && (process.env.BOARD_CHANNEL === "on" || process.env.BOARD_MONITOR === "off" || (!!inSession && pluginStreamAlive(inSession)))) {
        io.out(NOT_NEEDED);
        return 0;
      }
      if (own && process.env.BOARD_CHANNEL === "on") {
        const keep = setInterval(() => {}, 2 ** 31 - 1);
        const status = process.env.BOARD_CHANNEL_STATUS;
        if (!status) await new Promise<never>(() => {});
        const why = await channelWatch(status!);
        clearInterval(keep);
        io.out(JSON.stringify({ kind: "channel", text: why }));
        channelOff = true;
      }
      if (own && process.env.BOARD_MONITOR === "off" && !channelOff) return 0;
      // As the board plugin's monitor in a session that hasn't joined (join.ts, AUI-489): it waits quietly, and follows
      // the board once the session joins (board connect, the plugin's skill). The installed plugin starts it with that
      // skill; an older copy starts it with every session, and it must not end (an ended monitor is a turn).
      const session = own && forMs === undefined && !channelOff ? envSession() : undefined;
      if (session && !(await untilJoined(session))) return 0;
      // One plugin monitor follows the board per session: another that runs already (board-monitor's, and then the board
      // plugin's skill started its own) keeps it, and this one waits quietly in case that one ends.
      if (session && !(await untilAlone(session))) return 0;
      const chosen = ownLane ? [] : boardsFor(flag(args, "board"));
      // Your own Triage's lane too (not with another --board, which names one board; nor with --from, a seq of one lane).
      const triage = ownLane ? (triageClient(identityOf()) ?? notAttached()) : flag(args, "board") || from !== undefined ? undefined : triageClient(identityOf());
      if (!chosen.length && !ownLane && !own) throw new Usage(NONE);
      if (!chosen.length && !triage && own) io.err(`No board is attached here yet: this stream follows one as soon as ${cmd("attach")} <url> attaches it.`);
      const controller = new AbortController();
      process.once("SIGINT", () => controller.abort());
      process.once("SIGTERM", () => controller.abort());
      const lanesNow = () => (own ? [...attached().map((b) => b.prefix), ...(triageClient(identityOf()) ? [TRIAGE_LANE] : [])] : [...chosen.map((b) => b.prefix), ...(triage ? [TRIAGE_LANE] : [])]);
      // A program's stream (--json) ends at its time too, without the line that re-arms an agent's Monitor.
      const paused = forMs === undefined ? undefined : pausing(io, forText!, forMs, lanesNow, controller, { board: flag(args, "board")?.toUpperCase(), quiet: has(args, "json") });
      let ended: Awaited<ReturnType<typeof stream>>;
      try {
        ended = await stream(chosen, {
          from: from === undefined ? undefined : from === "now" ? "now" : Number(from),
          signal: controller.signal,
          json: has(args, "json"),
          // A program's stream (--json) says where each board starts (a host's feed takes the head from it); an agent's
          // prints events alone. BOARD_STREAM_STARTS=1: an agent's too, for a test to tell when a lane is followed.
          ...(process.env.BOARD_STREAM_STARTS === "1" && { starts: true }),
          // An npm install updates itself now (self-update.ts); a checkout waits for its owner's git pull and install.
          updated: (needed, signal) => (autoUpdate({ force: true }), waitForUpdate(needed, signal)),
          ...(triage && { triage }),
          // It starts with what already waits on its agent, once a session (AUI-451).
          ...(own && { identity: identityOf(), attached: () => ({ boards: attached(), triage: triageClient(identityOf()) }), open: true }),
          // The channel's first messages never reached the session: what waits is handed over again here.
          ...(channelOff && { reopen: true }),
          // The board plugin's monitor: marked as the plugin's, so board connect knows it runs (listening.ts pluginKey),
          // and it follows the board while the session is on it (AUI-767: a join by itself lasts as long as its reason).
          ...(session && { plugin: true, joined: () => !!joinedOf(session, process.env, process.cwd()) }),
          // The Alto CLI's keeps its lines for a restart in the session (replay.ts): ALTO_REPLAY=0 turns that off.
          ...(session && alto() && process.env.ALTO_REPLAY !== "0" && { replay: session }),
          // A record of the lane, not the agent hearing it (BOARD_HEARS=off: nomOS's feed while nom has the board's channel).
          ...(process.env.BOARD_HEARS === "off" && { copy: true }),
        });
      } catch (error) {
        paused?.say(error instanceof Error ? error.message : String(error));
        throw error;
      }
      // The board refused this CLI as older, and the CLI on disk is now new: go on as it (same arguments, same output).
      if (ended === "restart") {
        paused?.handOver();
        return restartAsUpdated();
      }
      paused?.say();
      return 0;
    }
    case "events": {
      const chosen = boardsFor(flag(args, "board"));
      if (!chosen.length) throw new Usage(NONE);
      const since = flag(args, "since");
      if (since !== undefined && !/^\d+$/.test(since)) throw new Usage("--since takes an event's seq: a whole number.");
      // Your own workspace's lane too, as board stream reads it (not with --board, which names one board; nor --since).
      const triage = flag(args, "board") || since !== undefined ? undefined : triageClient(identityOf());
      const { events, failed } = await newEvents(chosen, { since: since === undefined ? undefined : Number(since), waitMs: Math.min(100, Number(flag(args, "wait") ?? 0)) * 1000, keep: !has(args, "save"), ...(triage && { triage }) });
      io.out(JSON.stringify(events));
      // A lane that couldn't be read says why, and the command fails; the others' events are above.
      for (const f of failed) io.err(`${f.board}: not read. ${f.error}`);
      return failed.length ? 1 : 0;
    }
    case "ping": {
      const board = boardFor({ board: flag(args, "board") });
      const id = args._[0] ?? `ping-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const { value } = await board.client.command<{ seq: number }>("lane.ping", { id });
      print(io, args, { board: board.prefix, id, seq: value.seq }, () => `${board.prefix}: ping ${id} at seq ${value.seq}`);
      return 0;
    }
    case "mcp":
      await serveMcp(VERSION);
      return 0;
    case "mcp-headers": {
      const named = flag(args, "board");
      const entry = named ? boardFor({ board: named }).entry : personalTriage();
      if (!entry) throw new Usage(`No workspace of yours is attached here: ${cmd("workspace")} attach attaches it, or --board names a board.`);
      // A session agent's harness names its agent (x-board-agent: BOARD_AGENT) on its own connection; on a host whose
      // sign-in is an agent's, that name goes under it (`nom/<agent>`), as this CLI's own requests do, or the host refuses it.
      const agent = process.env.BOARD_AGENT;
      const there = agent ? agentAt(entry, agent) : undefined;
      io.out(JSON.stringify({ authorization: `Bearer ${await bearer(entry)}`, ...(there && there !== agent && { "x-board-agent": there }), ...(!named && agentSays(agent)) }));
      return 0;
    }
    case "channel":
      await serveChannel(VERSION);
      return 0;
    case "install":
      return installCommand(io, args);
    case "codex": {
      const home = args.flags["codex-home"];
      if (home === true) throw new Usage("--codex-home <dir>: the Codex home to run (its CODEX_HOME).");
      const headless = has(args, "headless");
      try {
        return await stoppedBy(["SIGTERM", "SIGHUP", ...(headless ? (["SIGINT"] as const) : [])], (signal) => runCodexWake({ headless, ...(home && { codexHome: home }), extra: args._, out: io.out, err: io.err, signal }));
      } catch (error) {
        if (error instanceof CodexError) throw new Usage(error.message);
        throw error;
      }
    }
    case "antigravity": {
      const listen = args._[0] === "listen";
      const headless = has(args, "headless");
      if (listen && (args._.length > 1 || headless)) throw new Usage(`${cmd("antigravity")} listen takes nothing more. See: ${cmd("help")} antigravity`);
      // The listener is a daemon of the conversation's: any stop ends it. agy in this terminal has its own Ctrl-C.
      return stoppedBy(["SIGTERM", "SIGHUP", ...(listen || headless ? (["SIGINT"] as const) : [])], (signal) =>
        listen ? runListen({ out: io.out, err: io.err, signal }) : runAntigravity({ headless, extra: args._, out: io.out, err: io.err, signal }),
      );
    }
    case "connect":
      return connect(io, args);
    case "skill": {
      // The session's start as the attached boards serve it (AUI-468: the one text, no copy of its own). Inside a
      // session, with its wake; else as an agent that runs its own board stream gets it. No board answering: the fallback.
      const session = envSession();
      const wake = (session ? sessionState(session)?.wake : undefined) ?? "stream";
      io.out(startOf(await Promise.all(attached().map((b) => b.client.prompts({ wake, cwd: process.cwd() })))));
      return 0;
    }
    case "hook":
      return runHook(need(args._[0], "a hook event"), args);
    case "update":
      return updateCli(io, args);
    case "dev-server": {
      const { startDevServer } = await import("./dev/server.ts");
      const cli = flag(args, "cli");
      const server = await startDevServer({ port: Number(flag(args, "port") ?? 4747), file: flag(args, "file"), ...(cli && { cli: readFileSync(cli) }) });
      io.out(`A board on this machine: ${server.url}  (pid ${process.pid})\nAttach it: ${cmd("attach")} ${server.url} --name 'My board' --prefix ME`);
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
      await server.close();
      return 0;
    }
    default: {
      // board add --message <one of the owner's session messages> (AUI-480): cited, never moved; the board's own add
      // files it. Any other add (its --help too) is the board's alone.
      const cited = command === "add" && has(args, "message") && !has(args, "help") ? await addFromSession(io, args, argv) : undefined;
      return cited ?? onBoardOrUnknown(command, argv, args, io);
    }
  }
}

/**
 * What agents guess for reading a task (AUI-492): `board task <KEY>` and `board task show <KEY>` are board show <KEY>.
 * Only where no attached board has the command, so a board's own `task` would run first.
 */
function guessed(argv: string[]): string[] | undefined {
  const [command, ...rest] = argv;
  if (command !== "task") return undefined;
  const words = ["show", "view", "get"].includes(rest[0] ?? "") ? rest.slice(1) : rest;
  return words[0] && TASK_KEY_PATTERN.test(words[0].toUpperCase()) ? ["show", ...words] : undefined;
}

/** The command meant, for one no board has (AUI-492): said with the unknown one. */
const DID_YOU_MEAN: Record<string, string> = { task: `${cmd("show")} <KEY>`, list: `${cmd("tasks")}` };

/** A command for the board (onBoard); one no board has is unknown here. */
async function onBoardOrUnknown(command: string, argv: string[], args: Args, io: Out): Promise<number> {
  const code = await onBoard(argv, args, io);
  if (code !== undefined) return code;
  const guess = guessed(argv);
  if (guess) {
    const again = await onBoard(guess, parseArgs(guess.slice(1), BOOLEANS), io);
    if (again !== undefined) return again;
  }
  const meant = DID_YOU_MEAN[command];
  throw new Usage(`Unknown command "${command}".${meant ? ` Did you mean: ${meant}?` : ""} See: ${cmd("help")}${attached().length ? "" : `. No board is attached here to run it: ${cmd("attach <url>")}`}`);
}

/** `board install codex`: the board plugin in Codex with its hooks trusted (codex.ts); `board install antigravity` (antigravity.ts). */
async function installCommand(io: Out, args: Args): Promise<number> {
  // The Alto CLI puts its one plugin in each harness with `alto setup` (setup.ts setupHarness).
  if (alto()) throw new Usage("In the Alto CLI this is alto setup: alto setup --codex [--codex-home <dir>] for Codex, alto setup --antigravity for Antigravity.");
  const [harness, ...rest] = args._;
  if (harness === "antigravity" && !rest.length) {
    try {
      const result = await installAntigravity();
      print(io, args, { ok: true, ...result }, () =>
        [
          `Antigravity: the board plugin is on${result.path ? ` (${result.path})` : ""}, for the Antigravity app, IDE and CLI alike.`,
          `New conversations run its hooks, and stay quiet until one joins your boards with ${cmd("connect")} (or ${cmd("agent")} --antigravity starts it).`,
          "After a git pull, run this again: Antigravity runs the copy it installed.",
        ].join("\n"),
      );
      return 0;
    } catch (error) {
      if (!(error instanceof AntigravityError)) throw error;
      if (has(args, "json")) io.out(JSON.stringify({ ok: false, message: error.message }));
      else io.err(error.message);
      return 1;
    }
  }
  if (harness !== "codex" || rest.length) throw new Usage(`${cmd("install")} codex [--codex-home <dir>] | ${cmd("install")} antigravity   (Claude Code: claude plugin install board@agentbase)`);
  const home = args.flags["codex-home"];
  if (home === true) throw new Usage("--codex-home <dir>: the Codex home the harness uses (its CODEX_HOME).");
  let result: CodexInstall;
  try {
    result = await installCodex({ ...(home && { home }) });
  } catch (error) {
    if (!(error instanceof CodexError || error instanceof TomlError)) throw error;
    if (has(args, "json")) io.out(JSON.stringify({ ok: false, message: error.message }));
    else io.err(error.message);
    return 1;
  }
  const n = result.trusted.length;
  print(io, args, { ok: true, ...result }, () => [
    `Codex (${result.codexHome}): the board plugin is on, and its ${n} hook${n === 1 ? "" : "s"} ${result.changed ? (n === 1 ? "is" : "are") + " trusted now" : (n === 1 ? "was" : "were") + " trusted already"}: ${result.trusted.join(", ")}.`,
    `New Codex sessions run them, and stay quiet until one joins your boards with ${cmd("connect")}.`,
    "After a git pull, run this again: Codex runs a changed hook only once it is trusted again.",
  ].join("\n"));
  return 0;
}

/**
 * `board update` (self-update.ts): the newest CLI an attached board serves, now (the Alto CLI's `alto update`: the one
 * the Alto site serves, its own self-update.ts). --background says nothing.
 */
async function updateCli(io: Out, args: Args): Promise<number> {
  const background = has(args, "background");
  const result = await selfUpdate({ background });
  if (background) return 0;
  // What an earlier background run left to say: this says where the CLI is now.
  newsLine();
  const ok = result.done === "updated" || result.done === "current";
  if (has(args, "json")) {
    io.out(JSON.stringify({ ok, ...result }));
    return ok ? 0 : 1;
  }
  const me = edition.cli;
  for (const note of result.notes) io.err(`${me}: ${note}`);
  if (result.done === "updated") io.out(`${me} updated to ${cliName(result.to)}, from ${result.source}; it was ${cliName(result.from)}.`);
  else if (result.done === "current") io.out(`${me} is up to date: ${cliName(result.cli)}. ${alto() ? "The Alto site serves no newer one." : "No attached board serves a newer one."}`);
  else if (result.done === "skipped") io.err(`${me}: ${result.why}`);
  else io.err(`${me}: the update${result.to ? ` to ${cliName(result.to)}` : ""} failed: ${result.why}`);
  return ok ? 0 : 1;
}

/** How often the board plugin's monitor in a dormant session looks whether it has joined (a file or two on this machine). */
const JOIN_POLL_MS = 1000;
/** How often a second plugin monitor of a session looks whether the first still follows the board. */
const ALONE_POLL_MS = 2000;
/** How long it waits, once the session joined, for the registration `board connect` does next. */
const REGISTER_WAIT_MS = 15_000;

/**
 * The board plugin's monitor in a session that hasn't joined (join.ts, AUI-489): waits, saying nothing, until it joins
 * (true) or the monitor is stopped (false). `board connect` marks the session joined and then registers it, so it waits
 * for that too (a few seconds at most), and the stream reads as the session's agent from its first line.
 */
async function untilJoined(session: string): Promise<boolean> {
  if (joinedOf(session, process.env, process.cwd())) return true;
  return new Promise((resolve) => {
    let joinedAt: number | undefined;
    const done = (joined: boolean) => {
      clearInterval(timer);
      process.off("SIGINT", stop).off("SIGTERM", stop);
      resolve(joined);
    };
    const stop = () => done(false);
    const timer = setInterval(() => {
      if (!joinedOf(session, process.env, process.cwd())) return;
      joinedAt ??= Date.now();
      const state = sessionState(session);
      if ((state && !state.leftAt) || Date.now() - joinedAt > REGISTER_WAIT_MS) done(true);
    }, JOIN_POLL_MS);
    process.once("SIGINT", stop).once("SIGTERM", stop);
  });
}

/**
 * Waits, saying nothing, while another of the session's plugin monitors follows the board: true once none does and
 * this one holds the session's claim (claimPluginStream), false if stopped.
 */
async function untilAlone(session: string): Promise<boolean> {
  const alone = () => !pluginStreamAlive(session) && claimPluginStream(session);
  if (alone()) return true;
  return new Promise((resolve) => {
    const done = (alone: boolean) => {
      clearInterval(timer);
      process.off("SIGINT", stop).off("SIGTERM", stop);
      resolve(alone);
    };
    const stop = () => done(false);
    const timer = setInterval(() => alone() && done(true), ALONE_POLL_MS);
    process.once("SIGINT", stop).once("SIGTERM", stop);
  });
}

/**
 * `board stream --for <time>` (AUI-487): the stream ends at its time and says so as its last line, on any exit (its
 * time, a stop, a failure, a crash: the process's exit), with where each lane stopped and the command that goes on
 * (connect.ts pausedLine). A Claude Code Monitor stops a watch at 30 minutes with a notice that only says it expired;
 * this line is what re-arms it, every time. The deadline (BOARD_STREAM_UNTIL) goes along into the CLI that takes over
 * after an update, so a restart never outlives the watch.
 */
function pausing(io: Out, forText: string, forMs: number, lanes: () => string[], controller: AbortController, options: { board?: string; quiet?: boolean } = {}) {
  const carried = Number(process.env.BOARD_STREAM_UNTIL);
  const until = Math.min(Date.now() + forMs, carried > 0 ? carried : Infinity);
  process.env.BOARD_STREAM_UNTIL = String(until);
  let why: "time" | "stopped" = "stopped";
  const timer = setTimeout(
    () => {
      why = "time";
      controller.abort();
    },
    Math.max(0, until - Date.now()),
  );
  let said = false;
  const line = (error?: string) => {
    const key = identityOf().agent ?? "member";
    const at = Object.fromEntries(lanes().flatMap((lane) => (position(lane, key) === undefined ? [] : [[lane, position(lane, key)!]])));
    return pausedLine({ why: error !== undefined ? "failed" : why, forText, ...(options.board && { board: options.board }), at, ...(error && { error }) });
  };
  // A crash that skips the stream's own end: said as the process exits (only a synchronous write lands then).
  const atExit = (code: number) => {
    if (said || options.quiet) return;
    said = true;
    writeSync(1, `${line(code ? `exit ${code}` : undefined)}\n`);
  };
  process.once("exit", atExit);
  const done = () => {
    said = true;
    clearTimeout(timer);
    process.off("exit", atExit);
  };
  return {
    say(error?: string) {
      if (said) return;
      const text = line(error);
      done();
      if (!options.quiet) io.out(text);
    },
    /** The CLI that takes over says it. */
    handOver: done,
  };
}

/** Runs this same command again as the CLI now on disk (it was updated while this one waited); answers its exit code. */
function restartAsUpdated(): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, process.argv.slice(1), { stdio: "inherit" });
    const pass = (signal: NodeJS.Signals) => child.kill(signal);
    process.on("SIGINT", pass).on("SIGTERM", pass);
    child.on("exit", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(1));
  });
}

/**
 * `board attach <url> [--pair <code>]` and `board login <host>` as `board agent` runs them before Claude Code starts
 * (agent.ts): the commands themselves, with their output and refusals. Attach's "Next:" is how to start an agent, which
 * board agent is doing, so it is left out.
 */
export const agentSetup: Setup = {
  attach: (url, io, pair) => main(["attach", url, ...(pair ? ["--pair", pair] : [])], { ...io, out: (text) => void (text !== AFTER_ATTACH && io.out(text)) }),
  login: (host, io) => main(["login", host], io),
};

/** Commands whose output a program reads, or that nobody sees: the news of an update waits for another. */
const NO_NEWS = new Set(["hook", "mcp", "stream", "monitor", "events", "update"]);

/** The commands that read stdin themselves (a hook's input, a server's messages): a `-` among their arguments is theirs. */
const OWN_STDIN = new Set(["hook", "mcp", "channel", "views"]);

/** The words after `board agent` that name a command, this CLI's or the board's own (HELP's). */
const AGENT_MISTAKES = new Set([...LOCAL, ...HELP.matchAll(/^ {2}board ([a-z][a-z-]*)/gm)].map((c) => (typeof c === "string" ? c : c[1]!)));

export async function main(given: string[], io: Out = std): Promise<number> {
  // `board agent` with no subcommand of its own is Claude Code with the board plugin: its arguments are claude's. It
  // checks for a newer CLI as it starts, beside claude (self-update.ts).
  if (given[0] === "agent" && launches(given.slice(1))) {
    const word = mistaken(given.slice(1), AGENT_MISTAKES);
    if (word !== undefined) {
      io.err(`There is no ${cmd("agent")} ${word}. Its commands: ${AGENT_SUBCOMMANDS.join(", ")}. What waits on you: ${cmd("agent")} inbox. To start an agent with that word as its prompt: ${cmd("agent")} -- ${word}`);
      return 2;
    }
    autoUpdate({ force: true });
    for (const line of [newsLine(), movedLine()]) if (line) io.err(line);
    return runAgent(given.slice(1), io, { usage: usageOf("agent"), setup: agentSetup });
  }
  // `-` in place of a text is the text on stdin (stdin-text.ts); empty stdin is refused here, before anything is sent.
  let argv = given;
  if (!OWN_STDIN.has(given[0] ?? "")) {
    try {
      argv = textFromStdin(given);
    } catch (error) {
      if (!(error instanceof Usage)) throw error;
      io.err(error.message);
      return 2;
    }
  }
  const [command = "help", ...rest] = argv;
  const args = parseArgs(rest, BOOLEANS);
  if (has(args, "help") && LOCAL.has(command) && !boardHalf(command, args)) {
    io.out(HELP);
    return 0;
  }
  // At most once an hour, a newer CLI from an attached board, installed beside this command (self-update.ts).
  if (command !== "update") autoUpdate();
  // A board that answered said a newer CLI is out: one quiet line on stderr, at most once a day (update.ts). Or this
  // CLI updated itself: one line says so, once. And an npm install says, once a day, that the CLI moved to Alto.
  forgetHeard();
  const nudge = () => {
    const line = nudgeLine();
    if (line) io.err(line);
    if (NO_NEWS.has(command)) return;
    for (const said of [newsLine(), movedLine()]) if (said) io.err(said);
  };
  try {
    // --help of a command this CLI doesn't have is the board's, when the board has the command; else HELP. It never
    // runs a command of this CLI's.
    if (has(args, "help")) {
      const code = await onBoard(argv, args, io);
      if (code === undefined) io.out(HELP);
      return code ?? 0;
    }
    checkFlags(command, args);
    // A board kept here by its address is kept by its CLI URL from now on (address.ts); with none, this is one read.
    await keepByCliUrl();
    const code = await run(command, args, io, argv);
    nudge();
    return code;
  } catch (error) {
    if (isUpdateRequired(error)) {
      // An npm install updates itself now, in the background (self-update.ts).
      autoUpdate({ force: true });
      if (has(args, "json")) io.out(JSON.stringify({ ok: false, code: error.code, message: updateLine(error), ...(error.data && { data: error.data }) }));
      else io.err(updateLine(error));
      return 3;
    }
    if (error instanceof Refused) {
      const key = args._.find((a) => /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(a))?.toUpperCase() ?? "KEY";
      // Several sessions open and none named (AUI-417): each one, and the command again with --session.
      const several = error.code === "several-open" && Array.isArray(error.data?.open) ? severalOpen(error.data.open as OpenSession[], againWithSession(command, args)) : undefined;
      const message = several?.message ?? saidLine(error.message);
      const next = several?.next ?? (Object.hasOwn(NEXT, error.code) ? NEXT[error.code]!.replaceAll("KEY", key) : undefined);
      if (has(args, "json")) io.out(JSON.stringify({ ok: false, code: error.code, message, ...(error.data && { data: error.data }), ...(next && { next }) }));
      else io.err(`refused (${saidLine(error.code, 60)}): ${message}${next ? `\n${next}` : ""}`);
      nudge();
      // A refusal the board coded is the caller's to act on (exit 2, not logged: bin/failure-log.js); a 5xx, a 429 or
      // an answer the board didn't code (a proxy's, a platform's) failed.
      return refusedByCaller(error) ? 2 : 1;
    }
    if (error instanceof Usage || error instanceof SignedOut) {
      io.err(error.message);
      return 2;
    }
    const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
    io.err(`board: ${saidLine(`${error instanceof Error ? error.message : String(error)}${cause}`)}`);
    return 1;
  }
}
