/**
 * A click handler that lets only the first press of a double-click through: for a button whose row, file or question goes
 * away at once, where the second press is on the next one, which has moved there.
 */
export const firstPress = (run: () => void) => (e: { detail: number }): void => {
  if (e.detail < 2) run();
};
