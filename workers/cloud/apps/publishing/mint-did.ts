// No imports: the shell reads it with what wrote it (town-did.ts).

/** An app's name in its DID on alto.town: 1 to 32 lowercase letters, digits or hyphens, starting with a letter and not ending in a hyphen. */
export const SLUG = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$|^[a-z]$/;
