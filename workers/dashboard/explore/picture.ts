/**
 * A picture of the app's own page (pnpm app:stub <app>, 800 by 500 at twice the size), by its name in the catalog in
 * lower case with dashes: "PR Summaries" is previews/pr-summaries.jpg. An app with no picture shows none.
 */
const PREVIEWS = import.meta.glob<string>("./previews/*.jpg", { eager: true, import: "default" });
export const picture = (name: string) => PREVIEWS[`./previews/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`];
