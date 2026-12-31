import { screenTypes, type ScreenType } from "./screen-types.ts";

const draft = "https://json-schema.org/draft/2020-12/schema";
const id = { type: "string", pattern: "\\S" } as const;
const address = { type: "string", pattern: "\\S", description: "An email address, for example Ada Example <ada@example.com>." } as const;
const recipients = { type: "array", items: address } as const;
const date = { type: "string", format: "date-time" } as const;
const body = { type: "string", description: "Plain text with line breaks." } as const;
const message = { from: address, date, subject: { type: "string" }, body } as const;

const candidate = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": screenTypes.candidate.name,
  "description": screenTypes.candidate.description,
  "type": "object",
  "additionalProperties": false,
  "required": ["name"],
  "properties": {
    "id": { "type": "string", "pattern": "\\S", "description": "The candidate's id in the app they are from, for an app that reads them there." },
    "name": { "type": "string", "pattern": "\\S", "description": "The candidate's name." },
    "role": { "type": "string", "pattern": "\\S", "description": "The role they ask for." },
    "location": { "type": "string", "pattern": "\\S", "description": "Where they live." },
    "line": { "type": "string", "pattern": "\\S", "description": "One line on experience and current work." },
    "links": {
      "type": "array",
      "description": "Profiles and personal sites.",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["kind", "url"],
        "properties": {
          "kind": { "enum": ["github", "linkedin", "x", "site"], "description": "The site the link opens." },
          "url": { "$ref": "#/$defs/url" }
        }
      }
    },
    "github": {
      "type": "object",
      "additionalProperties": false,
      "description": "A GitHub account that may belong to the candidate.",
      "dependentRequired": { "start": ["levels"], "levels": ["start"] },
      "required": ["login"],
      "properties": {
        "login": { "type": "string", "pattern": "\\S", "description": "GitHub username without the @." },
        "sure": { "type": "boolean", "description": "False when only the name matches." },
        "total": { "type": "integer", "minimum": 0, "maximum": 9007199254740991, "description": "Contributions in the last year." },
        "start": { "type": "string", "format": "date", "description": "First day of the graph, YYYY-MM-DD." },
        "levels": { "type": "string", "pattern": "^[0-4]+$", "description": "One digit per day from start, from 0 for none to 4 for the most." },
        "counts": {
          "type": "array",
          "minItems": 1,
          "description": "Daily contributions. If given, total takes precedence.",
          "items": { "type": "integer", "minimum": 0, "maximum": 9007199254740991 }
        },
        "languages": { "type": "array", "items": { "type": "string", "pattern": "\\S" }, "description": "Programming languages used." },
        "repos": {
          "type": "array",
          "maxItems": 5,
          "description": "Repositories to show, most relevant first.",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["name"],
            "properties": {
              "name": { "type": "string", "pattern": "\\S", "description": "Repository name." },
              "stars": { "type": "integer", "minimum": 0, "maximum": 9007199254740991, "description": "Star count." },
              "url": { "$ref": "#/$defs/url" },
              "about": { "type": "string", "pattern": "\\S", "description": "One line on what the repository does." }
            }
          }
        }
      }
    },
    "note": { "type": "string", "pattern": "\\S", "description": "Screening note in plain text. Line breaks are kept." }
  },
  "$defs": {
    "url": { "type": "string", "format": "uri", "description": "An HTTPS URL without credentials." }
  }
} as const;

const candidateExample = {
  "id": "c_12",
  "name": "Ada Example",
  "role": "Product engineer",
  "location": "Portland, OR",
  "line": "Senior · 8 yrs · Engineer at Example",
  "links": [
    {
      "kind": "github",
      "url": "https://github.com/example"
    },
    {
      "kind": "site",
      "url": "https://example.com/work"
    }
  ],
  "github": {
    "login": "example",
    "sure": false,
    "total": 1234,
    "start": "2026-01-01",
    "levels": "00000410140021010041112201431200022313012231011101100103020023230001311210121012011222002000000000000000121002301101121110113121000101102401010042021101121202212030001301011113000312310043230001121100112003010013002101210211000031111100110200022211013321001032000421320102013001112200301020011011103311100001012013213000201111111112011001021101202232121202112110112",
    "languages": [
      "TypeScript",
      "Rust",
      "CSS"
    ],
    "repos": [
      {
        "name": "inkwell",
        "stars": 248,
        "url": "https://github.com/example/inkwell",
        "about": "A local-first notebook that syncs changes between devices."
      },
      {
        "name": "tab-check",
        "stars": 36,
        "url": "https://github.com/example/tab-check",
        "about": "Maps the keyboard focus order of a page and flags unreachable controls."
      }
    ]
  },
  "note": "Ada built the offline editor at Example and led the move to shared documents. The work samples cover keyboard access and recovery after a dropped connection.\nAsk how the team handled two people editing the same paragraph offline."
} as const;

const calendarInvite = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": screenTypes["calendar-invite"].name,
  "description": screenTypes["calendar-invite"].description,
  "type": "object",
  "additionalProperties": false,
  "required": ["invite"],
  "properties": {
    "timeZone": { "type": "string", "format": "time-zone", "description": "IANA time zone for the day. Defaults to the browser's." },
    "invite": {
      "type": "object",
      "additionalProperties": false,
      "description": "The event being proposed.",
      "required": ["start", "end"],
      "properties": {
        "id": { "type": "string", "pattern": "\\S", "description": "The event's id in the calendar it is from, for an app that reads it there." },
        "title": { "type": "string", "pattern": "\\S", "description": "Name of the invite." },
        "start": { "$ref": "#/$defs/instant" },
        "end": { "$ref": "#/$defs/instant", "description": "Must be after start." },
        "who": { "type": "string", "pattern": "\\S", "description": "Who the invite is from." },
        "whoTimeZone": { "type": "string", "format": "time-zone", "description": "Their IANA time zone." },
        "place": { "type": "string", "pattern": "\\S", "description": "Where to meet." },
        "link": { "type": "string", "format": "uri", "description": "HTTPS video call link without credentials." },
        "note": { "type": "string", "pattern": "\\S", "description": "Plain text with line breaks." },
        "state": { "enum": ["pending", "accepted", "declined", "tentative", "cancelled"], "description": "Response or cancellation. Defaults to pending." }
      }
    },
    "from": { "$ref": "#/$defs/instant", "description": "Start of the window. Defaults to three hours before the invite." },
    "to": { "$ref": "#/$defs/instant", "description": "End of the window. Defaults to three hours after the invite." },
    "events": {
      "type": "array",
      "description": "Other events that day.",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["start", "end"],
        "properties": {
          "title": { "type": "string", "pattern": "\\S", "description": "Event name." },
          "start": {},
          "end": { "description": "Must be after start." },
          "allDay": { "type": "boolean", "description": "Use calendar dates, ending on the first day after the event." },
          "skip": { "type": "boolean", "description": "The event can be skipped." }
        },
        "if": { "required": ["allDay"], "properties": { "allDay": { "const": true } } },
        "then": { "properties": { "start": { "$ref": "#/$defs/date" }, "end": { "$ref": "#/$defs/date" } } },
        "else": { "properties": { "start": { "$ref": "#/$defs/instant" }, "end": { "$ref": "#/$defs/instant" } } }
      }
    }
  },
  "$defs": {
    "instant": { "type": "string", "format": "date-time", "description": "ISO timestamp with UTC offset or Z." },
    "date": { "type": "string", "format": "date", "description": "Local date, YYYY-MM-DD." }
  }
} as const;

const calendarInviteExample = {
  "timeZone": "Europe/Zurich",
  "from": "2027-01-04T16:00:00+01:00",
  "to": "2027-01-04T20:00:00+01:00",
  "invite": {
    "id": "event_42",
    "title": "Call with Ada Example",
    "start": "2027-01-04T17:45:00+01:00",
    "end": "2027-01-04T18:00:00+01:00",
    "who": "Ada Example",
    "whoTimeZone": "America/New_York",
    "link": "https://meet.example.com/ada",
    "note": "Let's pick a cover for the spring issue.\nI'll bring both sketches.",
    "state": "pending"
  },
  "events": [
    {
      "title": "First day back",
      "start": "2027-01-04",
      "end": "2027-01-05",
      "allDay": true
    },
    {
      "title": "Design review",
      "start": "2027-01-04T16:30:00+01:00",
      "end": "2027-01-04T17:30:00+01:00"
    },
    {
      "title": "Open studio",
      "start": "2027-01-04T17:50:00+01:00",
      "end": "2027-01-04T18:20:00+01:00",
      "skip": true
    },
    {
      "title": "Dinner",
      "start": "2027-01-04T18:45:00+01:00",
      "end": "2027-01-04T20:00:00+01:00"
    }
  ]
} as const;

export const screenSchemas = {
  candidate: { data: candidate, example: candidateExample },
  "calendar-invite": { data: calendarInvite, example: calendarInviteExample },
  mail: {
    data: {
      $schema: draft, type: "object", additionalProperties: false, required: ["body"],
      properties: {
        id, ...message, to: recipients, cc: recipients,
        replyTo: { type: "object", additionalProperties: false, required: ["from", "body"], properties: message },
      },
    },
    example: { to: ["Ada Example <ada@example.com>"], subject: "Interview", body: "Hi Ada,\nCould we meet on Monday?" },
  },
} as const satisfies Record<ScreenType, { data: object; example: object }>;

type RequiredKeys<S> = S extends { required: readonly (infer K)[] } ? K : never;
// The calendar event's start and end are defined in the allDay branches.
type Fields<S> = S extends { then: { properties: infer A }; else: { properties: infer B } } ? A | B : unknown;
type ObjectValue<S, Root, Props> =
  { -readonly [K in keyof Props as K extends RequiredKeys<S> ? K : never]: Value<Props[K], Root> } &
  { -readonly [K in keyof Props as K extends RequiredKeys<S> ? never : K]?: Value<Props[K], Root> };
type Value<S, Root = S> =
  S extends { $ref: `#/$defs/${infer K}` } ? Root extends { $defs: Record<K, infer Def> } ? Value<Def, Root> : never :
  S extends { const: infer V } ? V :
  S extends { enum: readonly (infer V)[] } ? V :
  S extends { type: "array"; items: infer Item } ? Value<Item, Root>[] :
  S extends { type: "object"; properties: infer Props } ? ObjectValue<S, Root, Props & Fields<S>> :
  S extends { type: "string" } ? string :
  S extends { type: "integer" | "number" } ? number :
  S extends { type: "boolean" } ? boolean :
  S extends { type: "null" } ? null : unknown;

export type ScreenData<T> = T extends ScreenType ? Value<(typeof screenSchemas)[T]["data"]> : T;
