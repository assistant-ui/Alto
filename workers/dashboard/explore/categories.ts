/** The store's categories, by the key the catalog has them by, in the order Explore lists them, in English: Explore's page (its strings, which have them in its other languages too) and Library name them by this. */
export const CATEGORIES = {
  studio: "Studio",
  planning: "Planning",
  communication: "Communication",
  files: "Files",
  agents: "Agents",
  coding: "Coding",
};
/** The category of each app the catalog doesn't list yet, by its folder in apps/ (`unpublished`): Explore shows those to the team. */
export const UNPUBLISHED_CATEGORIES: Record<string, keyof typeof CATEGORIES> = { clock: "planning", ide: "coding", kit: "coding", maps: "planning", tips: "coding" };
/** One that isn't among them. */
export const OTHER_CATEGORY = "Other";
