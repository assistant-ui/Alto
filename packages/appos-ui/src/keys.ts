// Keys the way appOS's apps read them (appos-ui/keys: no components come with it).

/**
 * Whether a key press belongs to an input method that is composing text (Japanese, Chinese, Korean…): its Enter picks a
 * conversion and its Esc cancels one, so a field leaves them alone. Safari fires the Enter that commits a conversion
 * after compositionend, with isComposing false; its keyCode is still 229, the code browsers give a key the input method
 * took.
 */
export function composing(e: { nativeEvent: KeyboardEvent } | KeyboardEvent): boolean {
  const k = "nativeEvent" in e ? e.nativeEvent : e;
  return k.isComposing || k.keyCode === 229;
}
