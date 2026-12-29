// A person's page (/<handle>, path-open.tsx): their picture, their name and handle, and their files in the Alto cloud that
// whoever looks may open, the last changed first. To the person that is all of them; to anyone else the ones shared with
// them, which their own listing has already: the page asks for nothing more of anybody. The top of Alto's menu leads
// here (shell/header/header-menus.tsx). A handle is told only to who is signed in, as an invite by handle is.
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { copyText } from "alto-ui/clipboard";
import { Avatar, initials } from "../components/avatar";
import { Button, ghostButton } from "../components/button";
import { errorText } from "../components/error-boundary";
import { NothingHere } from "../components/nothing-here";
import { Skeleton, SkeletonReveal } from "../components/skeleton-reveal";
import { alone, errorLine, pageGrows, shareOpen } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { signIn } from "../account/sign-in/sign-in";
import { FileCards } from "../files/browser/file-cards";
import { hostsThat, useFiles } from "../files/listing/use-files";
import { CloudError } from "../platform/cloud/request";
import { UNREAD_WORDS, useAccount } from "../account/session";
import { openHomeFile } from "../files/opening/open-file";
import { CLOUD } from "../lib/live-workers/model";
import { failed, say } from "../lib/say";
import { useOpenApp } from "../files/opening/use-open-app";
import { openSettings } from "../shell/settings/open";
import { LIBRARY_PATH } from "../shell/tabs/tab-ids";
import type { HomeFile } from "../files/listing/entries";
import { personAt } from "../account/identity/profile";
import { Handle } from "../components/file-name";

/** The most files there are at first, and more with each press of Show more. */
const FILES = 12;

export function Person({ handle }: { handle: string }) {
  const account = useAccount();
  const { signInLabel } = useCloudSignIn();
  if (account.status === "signed-out")
    return (
      <div className={shareOpen}>
        <h2>Sign in to see <Handle of={handle} /></h2>
        <button type="button" onClick={() => signIn()}>
          {signInLabel}
        </button>
      </div>
    );
  if (account.status === "unavailable")
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this page</h2>
        <p>{account.unreachable ? UNREAD_WORDS : "The Alto cloud is not available here."}</p>
      </div>
    );
  return <Page key={handle} handle={handle} me={account.status === "signed-in" ? account.user.id : undefined} />;
}

function Page({ handle, me }: { handle: string; me?: string }) {
  const navigate = useNavigate();
  const [person, setPerson] = useState<Awaited<ReturnType<typeof personAt>> | Error>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!me) return;
    let stale = false;
    personAt(handle).then(
      // One they had before leads to the one they have.
      (p) => !stale && (p.handle === handle ? setPerson(p) : void navigate(`/${p.handle}`, { replace: true })),
      (e: unknown) => !stale && setPerson(e instanceof Error ? e : new Error(errorText(e))),
    );
    return () => void (stale = true);
  }, [handle, me, again, navigate]);
  if (person instanceof CloudError && person.code === "no-person") return <NothingHere>No one has the handle <Handle of={handle} />.</NothingHere>;
  if (person instanceof Error)
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this page</h2>
        <p>{person.message}</p>
        <button type="button" onClick={() => (setPerson(undefined), setAgain(again + 1))}>
          Try again
        </button>
      </div>
    );
  const mine = !!person && person.id === me;
  const name = person?.name ?? `@${handle}`;
  const copy = () => void copyText(`${location.origin}/${handle}`).then(() => say("Link copied"), failed);
  return (
    <div className={`${pageGrows} flex-1 min-w-0 box-border w-full max-w-180 mx-auto pt-12 px-6 pb-[var(--corner-room)] text-body leading-body max-desk:pt-6 max-[360px]:px-4`}>
      <SkeletonReveal loading={!person} skeleton={<HeadSkeleton />}>
        <header className="flex flex-wrap items-center gap-x-4 gap-y-3 [&>.avatar]:size-18 [&>.avatar]:border-none [&>.avatar]:bg-foreground [&>.avatar]:text-background [&>.avatar]:text-[length:24px]">
          <Avatar label={name} image={person?.image} text={initials(person?.name ?? handle)} />
          <div className="flex-1 min-w-40">
            <h1 className="m-0 text-title-lg leading-8 font-medium tracking-[-0.01em] wrap-anywhere" translate="no">{name}</h1>
            {person?.name && <p className="m-0 text-muted-foreground wrap-anywhere"><Handle of={handle} /></p>}
          </div>
          <div className="flex gap-2">
            {mine && (
              <Button className="secondary" onClick={() => openSettings("accounts", "Handle")}>
                Edit
              </Button>
            )}
            <Button className="secondary" onClick={copy}>
              Copy link
            </Button>
          </div>
        </header>
      </SkeletonReveal>
      {/* Whose they are is known with the person. */}
      <Files handle={handle} mine={mine} known={!!person} />
    </div>
  );
}

function Files({ handle, mine, known }: { handle: string; mine: boolean; known: boolean }) {
  const navigate = useNavigate();
  const { goFromHere } = useOpenApp(failed);
  const tree = useFiles();
  const [most, setMost] = useState(FILES);
  const files = useMemo(() => {
    if (!tree || tree instanceof Error) return [];
    // A file's address starts with its owner's handle (lib/address.ts).
    const theirs = tree.files.filter((f) => f.host === CLOUD && !f.home && f.path?.startsWith(`/${handle}/`));
    return theirs.map((file) => ({ file, used: Math.max(file.at ?? 0, file.updated ?? 0) })).sort((a, b) => b.used - a.used);
  }, [tree, handle]);
  const listed = tree && !(tree instanceof Error) ? tree : undefined;
  const lost = tree instanceof Error ? tree.message : hostsThat(listed, "unreachable").includes(CLOUD) ? "Alto can't read files from the cloud right now." : undefined;
  const loading = !known || (!lost && !files.length && (!listed || hostsThat(listed, "loading").includes(CLOUD)));
  const open = (file: HomeFile) => void openHomeFile(file).then(goFromHere(), failed);
  return (
    <section className="@container mt-10 flex flex-col gap-3" aria-label="Files">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="m-0 text-body leading-body font-medium">{mine || !known ? "Files" : "Shared with you"}</h2>
        {mine && files.length > 0 && (
          <button type="button" className={`${ghostButton} -mr-2.5`} onClick={() => navigate(LIBRARY_PATH)}>
            Open Library
          </button>
        )}
      </div>
      {mine && files.length > 0 && <p className="-mt-2 mx-0 mb-0 text-ui leading-ui text-muted-foreground">Others see only the files you share with them.</p>}
      {lost && <p className={`${errorLine} mt-0`} role="alert">{lost}</p>}
      <SkeletonReveal loading={loading} skeleton={<CardsSkeleton />}>
        {files.length ? (
          <FileCards files={files.slice(0, most)} live onOpen={open} />
        ) : (
          !lost && (
            <div className={alone}>
              <p>{mine ? "Files you save in your account show up here." : <><Handle of={handle} /> hasn't shared a file with you.</>}</p>
            </div>
          )
        )}
      </SkeletonReveal>
      {files.length > most && (
        <Button className="secondary self-center mt-2" onClick={() => setMost(most + FILES)}>
          Show more
        </Button>
      )}
    </section>
  );
}

const HeadSkeleton = () => (
  <div className="flex items-center gap-4">
    <Skeleton width={72} height={72} radius="50%" />
    <div className="grid gap-2">
      <Skeleton width={160} height={24} />
      <Skeleton width={88} height={16} />
    </div>
  </div>
);

const CardsSkeleton = () => (
  <div className="grid grid-cols-2 @min-[480px]:grid-cols-3 gap-3">
    {Array.from({ length: 6 }, (_, i) => (
      <Skeleton key={i} height={132} radius={16} />
    ))}
  </div>
);
