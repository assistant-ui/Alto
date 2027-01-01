// A candidate at a glance: where they are, how experienced, where they worked and studied, their best projects and
// credentials, from their profile. A line on their card, a section on their page. Nothing shows without a profile.
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { experienceLine, profileLine, type HiringProfile, type Listed } from "../shared/hiring";

/** On their card: location, experience, and where they work now (or the location alone before a profile). */
export function ProfileGlance({ c }: { c: Pick<Listed, "profile" | "location"> }) {
  const line = c.profile ? profileLine(c.profile) : c.location;
  if (!line) return null;
  return (
    <span className="mt-1 truncate text-11 text-foreground/75" data-hiring-profile-line>
      {line}
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-px text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </>
  );
}

const roleText = (r: HiringProfile["roles"][number]) => (r.title ? `${r.title}, ${r.org}` : r.org);
const schoolText = (s: HiringProfile["schools"][number]) => (s.degree ? `${s.degree}, ${s.name}` : s.name);

/** On their page, above GitHub: the profile as labelled rows. */
export function ProfileSection({ c }: { c: Pick<Listed, "profile" | "location"> }) {
  const p = c.profile;
  const location = p?.location ?? c.location;
  if (!p && !location) return null;
  const xp = p ? experienceLine(p) : "";
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-xs font-medium text-muted-foreground">Profile</h2>
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 rounded-xl border border-foreground/[0.08] bg-card px-3.5 py-3" data-hiring-profile>
        {location && <Row label="Location">{location}</Row>}
        {xp && <Row label="Experience">{xp}</Row>}
        {p && p.roles.length > 0 && (
          <Row label="Worked at">
            <ul className="flex flex-col gap-0.5">
              {p.roles.map((r) => (
                <li key={`${r.org}:${r.title ?? ""}`}>{roleText(r)}</li>
              ))}
            </ul>
          </Row>
        )}
        {p && p.schools.length > 0 && (
          <Row label="Studied">
            <ul className="flex flex-col gap-0.5">
              {p.schools.map((s) => (
                <li key={s.name}>{schoolText(s)}</li>
              ))}
            </ul>
          </Row>
        )}
        {p && p.projects.length > 0 && (
          <Row label="Projects">
            <ul className="flex flex-col gap-1.5" data-hiring-projects>
              {p.projects.map((x) => (
                <li key={x.name} className="min-w-0">
                  {x.url ? (
                    <a href={x.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1 font-medium hover:underline">
                      <span className="truncate">{x.name}</span>
                      <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    </a>
                  ) : (
                    <span className="font-medium">{x.name}</span>
                  )}
                  <p className="text-xs text-muted-foreground text-pretty">{x.about}</p>
                </li>
              ))}
            </ul>
          </Row>
        )}
        {p && p.credentials.length > 0 && (
          <Row label="Credentials">
            <ul className="flex flex-col gap-0.5">
              {p.credentials.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Row>
        )}
      </dl>
    </section>
  );
}
