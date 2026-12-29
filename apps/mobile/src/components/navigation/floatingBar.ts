/** Our floating tab bar's measurements, shared with the Assistant sheet that sits behind it on Home (Android). */
export const FLOATING_BAR = { side: 20, height: 62, minBottom: 14 };

/**
 * iOS 26: the system bar's own measurements on an iPhone with a home indicator. If our + doesn't sit exactly over the round button at
 * the end of the bar on a device, change them here.
 */
export const SYSTEM_BAR = { side: 21, bottom: 21, height: 62 };
/** Room between the bar and the + when it floats above it (the ask box is hidden). */
export const PLUS_GAP = 12;
/** The row to ask the Assistant, above the bar. */
export const ASK_BOX = { height: 52, gap: 8 };
/** The sheet of glass behind the bar that holds that row (AskSheet): how far it reaches round the bar, and the room between bar and row. */
export const SYSTEM_SHEET = { around: 8, over: 2 };
