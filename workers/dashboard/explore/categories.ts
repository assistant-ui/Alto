/** The store's categories, by the key the catalog has them by, in the order Explore lists them, in English: Explore's page (strings.ts, which has them in its other languages too) and Library (../src/apps/catalog/other-apps.ts) name them by this. */
export const CATEGORIES = {
  studio: "Studio",
  write: "Write",
  design: "Design",
  notes: "Notes",
  voice: "Voice",
  communication: "Communication",
  planning: "Planning",
  files: "Files",
  games: "Games",
  agents: "Agents",
  history: "Agent history",
  ai: "AI accounts",
  coding: "Coding",
  review: "Review",
  help: "Help",
};
/** The category of each app the catalog doesn't list yet, by its folder in apps/ (scripts/apps/app-icons.ts unpublished): Explore shows those to the team. */
export const UNPUBLISHED_CATEGORIES: Record<string, keyof typeof CATEGORIES> = { clock: "planning", ide: "coding", images: "studio", kit: "design", tips: "help" };
/** One that isn't among them. */
export const OTHER_CATEGORY = "Other";
