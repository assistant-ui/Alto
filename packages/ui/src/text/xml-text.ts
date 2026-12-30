/** Text with a space for each control character XML 1.0 forbids, such as the vertical tab some programs copy for a line break: with one of them in it, a document doesn't open. */
export const xmlText = (text: string): string => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, " ");
