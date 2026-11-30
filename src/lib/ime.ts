/**
 * Whether a key press belongs to an input method still composing text (Chinese, Japanese, Korean
 * and others): its Enter picks a candidate and its Escape cancels it, so they mustn't save or close.
 * Safari reports the composition's last Enter with `isComposing` false but keyCode 229.
 */
export const isComposing = (event: {nativeEvent: KeyboardEvent; keyCode: number}) =>
  event.nativeEvent.isComposing || event.keyCode === 229;
