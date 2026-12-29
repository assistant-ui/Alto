/** Class names, leaving out the ones that are off: cx("toast", problem && "is-problem"). */
export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");
