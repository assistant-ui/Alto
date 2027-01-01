// What a message is asked with, in one menu from one button: where it runs, the provider there, its model, and how hard
// that thinks, in columns from left to right. A choice fills what is right of it with what was used there last, so one
// press is enough for most. Only what there is a choice of is there: no column of places for a person without a computer
// of their own, no rail for one provider, no last column for a model without levels. On a narrow page it is a step at a
// time, opening on the models, with a way back to the places. Experimental, for the agents on a person's computers (agents.ts).
import { ArrowLeft01Icon, Search01Icon, ShieldUserIcon, StarIcon } from "@hugeicons/core-free-icons";
import { findByName } from "alto-ui/find";
import { commitFirst, composing } from "alto-ui/keys";
import { type AnyIcon, Icon, IconButton, LikeIcon, Pop, Tip, TrayButton } from "alto-ui/kit";
import { change, kept } from "alto-ui/kept";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { sameFavorite, type Favorite } from "../shared/chat";

export interface Level {
  id: string;
  name: string;
  default?: true;
}
export interface PickModel {
  id: string;
  name: string;
  default?: true;
  /** A few words on it, at its row's end. */
  about?: string;
  /** How hard it can think; none where it has no levels. */
  efforts?: Level[];
}
export interface Provider {
  id: string;
  name: string;
  icon: AnyIcon;
  /** Why none of its models can be picked now, such as that it is signed out there. */
  problem?: string;
  models: PickModel[];
}
export interface Place {
  id: string;
  name: string;
  icon: AnyIcon;
  /** Why it can't be picked now, in a word or two at its row's end: it is grey, and after those that can. */
  off?: string;
  /** That it refuses, as briefly. It is grey and last too, but can be picked: why, and what to do about it, is said there. */
  refuses?: string;
}
/** What is picked. Without a provider, model or effort: what was used there last, or its default. */
export interface Picked {
  place: string;
  provider?: string;
  model?: string;
  effort?: string;
}

type Last = Record<string, { provider?: string; model?: Record<string, string>; effort?: Record<string, string> }>;
const last = () => kept<Last>("picked") ?? {};
/** Remembers a pick for its place: the provider, that provider's model, and that model's effort, also the one it takes by itself. */
function remember({ place, provider, model, effort }: Picked) {
  // Another window's pick for another place stays.
  change<Last>("picked", (all = {}) => {
    const was = all[place] ?? {};
    return { ...all, [place]: { provider: provider ?? was.provider, model: { ...was.model, ...(provider && model && { [provider]: model }) }, effort: { ...was.effort, ...(model && effort !== undefined && { [model]: effort }) } } };
  });
}

/** What `want` comes to among `providers`: each part as asked for, else as used there last, else its default. `asIs`: it is what a conversation runs with, so nothing used last stands in for a part it doesn't name. */
export function settle(providers: Provider[], want: Picked, asIs = false): { provider?: Provider; model?: PickModel; effort?: Level } {
  const was = (!asIs && last()[want.place]) || {};
  const usable = providers.filter((p) => !p.problem);
  const provider = providers.find((p) => p.id === want.provider) ?? usable.find((p) => p.id === was.provider) ?? usable[0] ?? providers[0];
  if (!provider || provider.problem) return { provider };
  const model = provider.models.find((m) => m.id === want.model) ?? provider.models.find((m) => m.id === was.model?.[provider.id]) ?? provider.models.find((m) => m.default) ?? provider.models[0];
  const effort = model?.efforts?.find((e) => e.id === want.effort) ?? model?.efforts?.find((e) => e.id === was.effort?.[model.id]) ?? model?.efforts?.find((e) => e.default) ?? model?.efforts?.[0];
  return { provider, model, effort };
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 600px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 600px)");
    const changed = () => setNarrow(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  return narrow;
}

const NO_FAVORITES: Favorite[] = [];

/**
 * The button and its menu. `places`: where it can run, with the one that is picked; one alone is not listed. `providers`:
 * those of the picked place, none while they aren't known. `fixed`: the conversation has begun, so its place and provider
 * stay, and `still` says whether its model and effort can change. `mode`: how an agent runs there, said at the foot.
 */
export function Picker({ places: given, providers, value, onChange, fixed, still = true, mode, problem, onElsewhere, onOpen, favorites = NO_FAVORITES, onFavor, iconOf, offers }: { /** The models the person starred, of any place: a short list over the models, each picked whole with one press. `onFavor` stars one, or takes its star off; `iconOf`: its provider's mark; `offers`: what another place than the picked one has, where that is known. */ favorites?: Favorite[]; onFavor?: (what: Favorite, on: boolean) => void; iconOf?: (what: Favorite) => AnyIcon | undefined; offers?: (place: string) => Provider[] | undefined; places: Place[]; providers?: Provider[]; value: Picked; onChange: (to: Picked) => void; fixed?: boolean; still?: boolean; mode?: string; /** Why the picked place has nothing to pick from, in place of its models. */ problem?: string; /** The conversation has begun, so it stays where it is: another place starts a new one there, and this is told which, with what was picked of it where a starred one was pressed. */ onElsewhere?: (to: { place: string; pick?: Picked }) => void; onOpen?: () => void }) {
  // Those that can be picked first.
  const last = (p: Place) => !!(p.off || p.refuses);
  const places = [...given.filter((p) => !last(p)), ...given.filter(last)];
  const narrow = useNarrow();
  const [step, setStep] = useState<"place" | "model" | "effort">("model");
  const [find, setFind] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const place = given.find((p) => p.id === value.place) ?? given[0]!;
  const { provider, model, effort } = settle(providers ?? [], value, fixed);
  const several = places.length > 1;
  /** A press says one part. What is right of it is settled here, once, so what is shown is what is handed on. Another place is handed on alone: what it has isn't known yet. */
  const pick = (to: Picked) => {
    if (to.place !== place.id) return onChange(to);
    const got = settle(providers ?? [], to);
    const whole = { place: to.place, provider: got.provider?.id, model: got.model?.id, effort: got.effort?.id };
    remember(whole);
    onChange(whole);
  };
  const models = findByName(provider?.models ?? [], find, (m) => m.name);
  // An effort the model takes by itself has no word in the button.
  const what = [model?.name ?? provider?.name, effort?.id ? effort.name : undefined].filter(Boolean).join(" ");
  const label = [several && place.id !== given[0]!.id ? place.name : undefined, what].filter(Boolean).join(" · ") || place.name;

  /** Up and down within a column, left and right between them; in the search field only from its ends. */
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = e.target as HTMLElement;
    const col = at.closest<HTMLElement>("[data-col]");
    if (!col || composing(e)) return;
    const typing = at instanceof HTMLInputElement;
    // A row's star is reached by Tab, not by the arrows.
    const rows = [...col.querySelectorAll<HTMLElement>(":is(button.mi, button.ib):not([aria-disabled=true]), input")];
    const to = (el?: HTMLElement | null) => el && !commitFirst(e) && (e.preventDefault(), el.focus());
    if (e.key === "ArrowDown") to(rows[rows.indexOf(at) + 1]);
    else if (e.key === "ArrowUp") to(rows[rows.indexOf(at) - 1]);
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (typing && (at.selectionStart !== at.selectionEnd || at.selectionStart !== (e.key === "ArrowLeft" ? 0 : at.value.length))) return;
      const cols = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-col]")];
      const next = cols[cols.indexOf(col) + (e.key === "ArrowLeft" ? -1 : 1)];
      to(next?.querySelector<HTMLElement>("[aria-pressed=true], [aria-checked=true], input") ?? next?.querySelector<HTMLElement>("button"));
    }
  };
  const row = (key: string, name: string, on: boolean, run: () => void, { icon, end, off, dim }: { icon?: AnyIcon; end?: string; off?: boolean; dim?: boolean } = {}) => (
    <button key={key || undefined} type="button" role="menuitemradio" aria-checked={on} aria-disabled={off || undefined} data-disabled={off || undefined} className={dim ? "mi pick-dim" : "mi"} onClick={off ? undefined : run}>
      {icon && <Icon name={icon} size={16} />}
      <span className="mi-text">{name}</span>
      {end && <span className="mi-end">{end}</span>}
      {on && <span className="mi-check"><Icon name="check" size={16} /></span>}
    </button>
  );
  const shows = (which: typeof step) => !narrow || step === which;
  /** The row whose star was pressed last, while the menu is open: that star alone pops, not the same model's in the list of the starred. */
  const [popped, setPopped] = useState<string>();
  /** A row with its star at its end. */
  const starred = (key: string, what: Favorite, on: boolean, line: ReactNode) => (
    <div key={key} className="pick-row">
      {line}
      {onFavor && (
        <Tip label={on ? "Take the star off" : "Star it"} side="right">
          <button type="button" className="pick-star" aria-pressed={on} aria-label={`${on ? "Take the star off" : "Star"} ${what.names.model}`} onClick={() => (setPopped(on ? undefined : key), onFavor(what, !on))}>
            <LikeIcon icon={StarIcon} on={on} pops={popped === key ? 1 : 0} size={14} />
          </button>
        </Tip>
      )}
    </div>
  );
  /** A model of the place and provider shown, as a favorite would keep it: with the effort it would be picked with now. */
  const favoriteOf = (m: PickModel): Favorite => {
    const level = settle(providers ?? [], { place: place.id, provider: provider!.id, model: m.id }).effort;
    return { place: place.id, provider: provider!.id, model: m.id, ...(level?.id && { effort: level.id }), names: { place: place.name, provider: provider!.name, model: m.name, ...(level?.id && { effort: level.name }) } };
  };
  // The starred ones: all of them, also one whose place isn't there now, which is grey and keeps its star to take off. Once a conversation has begun here, not those of another provider in this place: it can't change to them.
  const stars = favorites.filter((f) => !(fixed && f.place === place.id && f.provider !== provider?.id));
  /** Why a starred one can't be picked now, in a word or two: its place is away or isn't among the places any more, or what that place has is known and this isn't among it, so a press would start something else. It keeps its star to take off. */
  const offOf = (f: Favorite) => {
    const at = given.find((p) => p.id === f.place);
    if (at?.off) return at.off;
    const has = at && (f.place === place.id ? providers : offers?.(f.place));
    const of = has?.find((p) => p.id === f.provider);
    return !at || (has && !(of && !of.problem && of.models.some((m) => m.id === f.model))) ? "Not available" : undefined;
  };
  /** Picks all of one with one press: here, or by going to its place, where what was remembered for it is picked. */
  const take = (f: Favorite, close: () => void) => {
    if (offOf(f)) return;
    // One starred without an effort was starred at the level a model takes by itself: that level, not the one used last.
    const whole = { place: f.place, provider: f.provider, model: f.model, effort: f.effort ?? "" };
    remember(whole);
    if (f.place === place.id) onChange(whole);
    else if (onElsewhere) onElsewhere({ place: f.place, pick: whole });
    else onChange(whole);
    close();
  };
  return (
    <Pop
      label="Model"
      side="top"
      align="start"
      // With one column, of models alone, it is as narrow as a menu, and as high as its rows.
      className={several || (providers?.length ?? 0) > 1 || providers?.some((p) => p.models.some((m) => m.efforts)) ? "pick" : "pick is-plain"}
      focus={() => search.current}
      onOpenChange={(open) => open && (setStep("model"), setFind(""), setPopped(undefined), onOpen?.())}
      trigger={
        <TrayButton on icon={provider?.icon ?? place.icon} label={several && place.id !== given[0]!.id ? place.name : what || place.name} aria-label={`Model: ${label}`} end={several && place.id !== given[0]!.id && what ? <span className="pick-what">· {what}</span> : undefined} />
      }
    >
      {(close) => (
        <div role="menu" aria-label="Model" onKeyDown={keys}>
          <div className="pick-cols">
            {several && shows("place") && (
              <div className="pick-places" data-col role="group" aria-label="Where it runs">
                {(fixed || onElsewhere ? [place] : places).map((p) => row(p.id, p.name, p.id === place.id, () => (p.id !== place.id && pick({ place: p.id }), setStep("model")), { icon: p.icon, end: p.off ?? p.refuses, off: !!p.off, dim: !!p.refuses }))}
                {onElsewhere && <div className="menu-label">New conversation on</div>}
                {onElsewhere && places.filter((p) => p.id !== place.id).map((p) => row(p.id, p.name, false, () => (onElsewhere({ place: p.id }), close()), { icon: p.icon, end: p.off ?? p.refuses, off: !!p.off, dim: !!p.refuses }))}
              </div>
            )}
            {shows("model") && (providers?.length ?? 0) > 1 && (
              <div className="pick-rail" data-col role="group" aria-label="Provider">
                {providers!.map((p) => <IconButton key={p.id} side="right" icon={p.icon} label={p.problem ? `${p.name}: ${p.problem}` : p.name} on={p === provider} disabled={!!p.problem || (fixed && p !== provider)} onClick={() => pick({ place: place.id, provider: p.id })} />)}
              </div>
            )}
            {shows("model") && (
              <div className="pick-models" data-col role="group" aria-label={provider ? `${provider.name}'s models` : "Models"}>
                {narrow && several && <button type="button" className="mi pick-back" onClick={() => setStep("place")}><Icon name={ArrowLeft01Icon} size={16} /><span className="mi-text">{place.name}</span></button>}
                <label className="pick-find">
                  <Icon name={Search01Icon} size={16} />
                  <input ref={search} value={find} placeholder="Search models" aria-label="Search models" autoComplete="off" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !composing(e) && !commitFirst(e) && models[0] && still && (pick({ place: place.id, provider: provider!.id, model: models[0].id }), models[0].efforts ? setStep("effort") : close())} />
                </label>
                {!providers ? <p className="pick-none">{problem ?? `Asking ${place.name}`}</p> : provider?.problem ? <p className="pick-none">{provider.name}: {provider.problem}</p> : !models.length && <p className="pick-none">{find ? "No model matches." : "No models to pick from."}</p>}
                {!find.trim() && stars.length > 0 && (
                  <>
                    <div className="menu-label">Favorites</div>
                    {stars.map((f) => {
                      const off = offOf(f);
                      const here = f.place === place.id && f.provider === provider?.id && f.model === model?.id && (f.effort ?? "") === (effort?.id ?? "");
                      // The model and its effort, with where it runs at the row's end; its provider is its mark.
                      return starred(`star ${f.place} ${f.provider} ${f.model}`, f, true, row("", [f.names.model, f.names.effort].filter(Boolean).join(" "), here, () => take(f, close), { icon: iconOf?.(f), end: off ? `${f.names.place}: ${off}` : given.length > 1 ? f.names.place : undefined, off: !!off || (f.place === place.id && !still) }));
                    })}
                    <div className="menu-line" />
                  </>
                )}
                {!provider?.problem && models.map((m) => starred(m.id, favoriteOf(m), favorites.some((f) => sameFavorite(f, { place: place.id, provider: provider!.id, model: m.id })), row("", m.name, m === model, () => (pick({ place: place.id, provider: provider!.id, model: m.id }), m.efforts ? setStep("effort") : close()), { icon: provider!.icon, end: m.about, off: !still })))}
              </div>
            )}
            {model?.efforts && shows("effort") && (
              <div className="pick-effort" data-col role="group" aria-label={`Effort of ${model.name}`}>
                {narrow ? <button type="button" className="mi pick-back" onClick={() => setStep("model")}><Icon name={ArrowLeft01Icon} size={16} /><span className="mi-text">{model.name}</span></button> : <div className="pick-head"><span>Effort</span><span>{model.name}</span></div>}
                {model.efforts.map((e) => row(e.id, e.name, e === effort, () => (pick({ place: place.id, provider: provider!.id, model: model.id, effort: e.id }), close()), { off: !still }))}
              </div>
            )}
          </div>
          {mode && (
            <div className="pick-foot">
              <Tip label="Agents on your hosts act without asking you first, for now" side="top"><span tabIndex={0}><Icon name={ShieldUserIcon} size={14} />{mode}</span></Tip>
            </div>
          )}
        </div>
      )}
    </Pop>
  );
}
