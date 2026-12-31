import type { Processor } from "unified";

/**
 * A remark plugin, after remark-gfm: in "9~10시, 2~3시" both ~ stay. remark-gfm strikes what is between two single ~, as
 * GitHub does, and hides them. Here one after a letter or a digit begins nothing. It still ends: ~취소~했다 is struck.
 */
export function ranges(this: Processor) {
  for (const { text } of this.data().micromarkExtensions ?? [])
    for (const mark of [text?.[126] ?? []].flat()) {
      const { tokenize } = mark;
      mark.tokenize = function (effects, ok, nok) {
        const before = String.fromCharCode(this.previous ?? 0);
        return tokenize.call(
          this,
          effects,
          (code) => {
            const token = this.events.at(-1)![1];
            if (token.end.offset - token.start.offset === 1 && /[\p{L}\p{N}]/u.test(before)) token._open = false;
            return ok(code);
          },
          nok,
        );
      };
    }
}
