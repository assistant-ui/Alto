import { useState } from 'react';

/** State that a parent may own. With `value` it is controlled; without, it starts at `defaultValue` and looks after itself.
    Either way `onChange` hears every change. */
export function useControlled<T>(value: T | undefined, defaultValue: T, onChange?: (next: T) => void): [T, (next: T) => void] {
  const [inner, setInner] = useState(defaultValue);
  const controlled = value !== undefined;
  const set = (next: T) => {
    if (!controlled) setInner(next);
    onChange?.(next);
  };
  return [controlled ? value : inner, set];
}
