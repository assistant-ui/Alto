// A blueprint's history (/b/<id>/history) and single version diff (/b/<id>/v/<n>), plus removing and restoring it.
import { Button, confirm } from "alto-ui";
import { DiffRows, lineDiff } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useMemo, useState } from "react";
import { Colophon, go, Header, isOwner, Link, post, Quiet, Row, Screen, Section, Time } from "./page";
import type { HistoryShown, Shown } from "./routes";
import { thisVisit, patchHistory } from "./state";

/** You remove a blueprint (it leaves the list at once, and its versions stay), or restore a removed one. */
async function onBlueprint(id: string, action: "remove" | "restore", version?: number) {
  /** Still on this history: gone elsewhere meanwhile, its answer moves and says nothing. */
  const onScreen = thisVisit();
  const here = () => {
    const s = onScreen();
    return s?.name === "history" && s.id === id && !!s.busy;
  };
  patchHistory({ busy: true, failed: undefined });
  try {
    await post(`/blueprints/${id}/${action}`, version === undefined ? {} : { version });
    if (here()) go(action === "remove" ? "/" : `/b/${id}`, true);
  } catch (e) {
    if (here()) patchHistory({ busy: false, failed: errorText(e) });
  }
}

export function HistoryScreen({ s }: { s: HistoryShown }) {
  const { id, page: data, notTaken } = s;
  const title = data.blueprint?.title ?? id;
  return (
    <Screen header={<Header title={title} back={`/b/${id}`} />}>
      <Section title="Versions">
        {data.history.map((v) => (
          <Row
            key={v.version}
            to={`/b/${id}/v/${v.version}`}
            title={v.removed ? `Version ${v.version}: removed` : `Version ${v.version}`}
            line={v.reason || undefined}
            meta={
              <>
                {v.by ? `${v.by} · ` : ""}
                <Time at={v.at} />
              </>
            }
          />
        ))}
      </Section>
      {notTaken.length > 0 && (
        <Section title="Not taken" quiet>
          {notTaken.map((p) => (
            <Row
              key={p.id}
              to={`/b/${id}?p=${p.id}`}
              line={p.reason}
              meta={
                <>
                  {`${p.by} · ${p.status === "rejected" ? "rejected" : "withdrawn"} `}
                  <Time at={p.decided ?? p.updated} />
                </>
              }
            />
          ))}
        </Section>
      )}
      {data.blueprint && data.removed && isOwner() && (
        <div className="mt-2 flex flex-col items-start gap-2">
          <Button variant="outline" disabled={s.busy} onClick={() => void onBlueprint(id, "restore")}>
            {s.busy ? "Restoring" : "Restore"}
          </Button>
          {s.failed && <ErrorLine className="text-sm">{s.failed}</ErrorLine>}
        </div>
      )}
      {data.blueprint && !data.removed && isOwner() && (
        <div className="mt-2">
          {s.removing ? (
            <div className="flex flex-col gap-2.5 rounded-surface border p-3.5">
              <p>{`Remove ${title}? It leaves your list, and you can restore it here.`}</p>
              {s.failed && <ErrorLine className="text-sm">{s.failed}</ErrorLine>}
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={() => void onBlueprint(id, "remove", data.blueprint?.version)}>
                  {s.busy ? "Removing" : "Remove"}
                </Button>
                <Button variant="outline" className="max-sm:flex-1" onClick={() => patchHistory({ removing: false, failed: undefined })}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={() => patchHistory({ removing: true, failed: undefined })}>
              Remove this blueprint
            </Button>
          )}
        </div>
      )}
    </Screen>
  );
}

export function VersionScreen({ s }: { s: Extract<Shown, { name: "version" }> }) {
  const { id, version, page: data } = s;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const restore = async () => {
    const here = thisVisit();
    if (!(await confirm({ title: `Restore version ${version}?`, text: "Its text becomes the next version. All versions stay in history.", action: "Restore" })) || !here()) return;
    setBusy(true);
    setFailed("");
    try {
      await post(`/blueprints/${id}/restore`, { from: version, current: data.blueprint?.version });
      if (here()) go(`/b/${id}`, true);
    } catch (e) {
      if (here()) setFailed(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const meta = data.history.find((v) => v.version === version);
  const lines = useMemo(() => lineDiff(data.previous ?? "", data.text ?? ""), [data.previous, data.text]);
  return (
    <Screen header={<Header title={`${data.blueprint?.title ?? id}, version ${version}`} back={`/b/${id}/history`} />}>
      {meta && (
        <Colophon top>
          {meta.reason ?? ""}
          {meta.by ? ` · ${meta.by} · ` : " · "}
          <Time at={meta.at} />
          {meta.proposal ? " · " : ""}
          {meta.proposal ? (
            <Link to={`/b/${id}?p=${meta.proposal}&single`} className="underline underline-offset-2">
              its conversation
            </Link>
          ) : (
            ""
          )}
        </Colophon>
      )}
      {lines ? (
        <div className="overflow-hidden rounded-surface border">
          <DiffRows lines={lines} />
        </div>
      ) : (
        <Quiet>Too large to show as a diff.</Quiet>
      )}
      {isOwner() && meta && !meta.removed && version !== data.blueprint?.version && (
        <div className="mt-4">
          <Button variant="outline" disabled={busy} onClick={restore}>{busy ? "Restoring" : "Restore this version"}</Button>
          {failed && <ErrorLine className="mt-2 text-sm">{failed}</ErrorLine>}
        </div>
      )}
    </Screen>
  );
}
