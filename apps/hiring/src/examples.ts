import type { Commands, Envelope } from "../../shared/collection";
import { SCREEN } from "../shared/application";

/** Made-up applicants, to try the app with: three of them screened. */
const EXAMPLES: { name: string; role: string; email: string; text: string; note?: string }[] = [
  {
    name: "Maya Lindqvist",
    role: "Design engineer",
    email: "maya@example.com",
    text: "I build interfaces that people don't have to think about. For six years I worked on a calendar used in clinics, where a wrong tap costs somebody an afternoon.\n\nWhat I'd bring: a small component library I maintain with two friends, and a habit of testing with a keyboard first.\n\nI can start in March and would like to work from Lisbon.",
    note: "For: six years on one product, keyboard first, real users under pressure.\nAgainst: no work of ours to compare with.\nI would talk to them.",
  },
  {
    name: "Jonas Fjeldstad",
    role: "Backend engineer",
    email: "jonas@example.com",
    text: "I run the booking service of a ferry company. It has been down for nine minutes in three years, and I can tell you about each of them.",
    note: "For: nine minutes in three years.\nAgainst: nothing yet. I would talk to them this week.",
  },
  {
    name: "Tobias Achterberg",
    role: "Design engineer",
    email: "tobias@example.com",
    text: "My portfolio is at https://example.com/tobias. I mostly do animation, and some of it is even useful.",
    note: "For: honest about what is useful.\nAgainst: little to go by, and we need forms more than motion.",
  },
  { name: "Leila Haddad", role: "Developer relations", email: "leila@example.com", text: "I teach a night class in programming and write the handouts myself. Forty people finished it last year." },
  { name: "Samir Delacroix", role: "Backend engineer", email: "samir@example.com", text: "Short version: I like queues, dead letter queues most of all." },
];

/** What is left of them to put in, in a file that has nothing but examples: each one, and its note where it still waits for one. */
const left = (activities: Envelope[]) =>
  EXAMPLES.map((example) => ({ ...example, one: activities.find((a) => a.title === example.name) })).filter(({ note, one }) => !one || (note !== undefined && one.waits?.what === SCREEN));

export const examplesLeft = (activities: Envelope[]): boolean => activities.every((a) => EXAMPLES.some(({ name }) => name === a.title)) && left(activities).length > 0;

/** `activities`: what the file has. What a try before this one put in stays as it is: each request counts once. */
export async function addExamples(activities: Envelope[], act: (...args: Parameters<Commands["act"]>) => Promise<{ activity: string }>) {
  for (const { note, one, ...application } of left(activities)) {
    const id = one?.id ?? (await act("add", null, application, { request: `example ${application.email}` })).activity;
    if (note) await act("screen", id, { note }, { request: `example note ${application.email}` });
  }
}
