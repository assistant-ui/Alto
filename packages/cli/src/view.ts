export const VIEW_HELP = `A file named <name>.view.json shows as a view in an entry from your owner's agent ({"view": "candidate", "data": {…}}, at most 64 KB). Always say in the text what it shows.`;

export function viewRefusal(text: string, names: string[]) {
  if (!text.trim() && names.some((name) => /\.view\.json$/i.test(name.trim()))) return "The entry's text has to say by itself what the view shows.";
}
