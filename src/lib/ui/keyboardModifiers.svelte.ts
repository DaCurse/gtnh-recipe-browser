export const keyboardModifiers = $state({ shift: false, ctrl: false });

export function updateKeyboardModifiers(event: KeyboardEvent | MouseEvent): void {
  keyboardModifiers.shift = event.shiftKey;
  keyboardModifiers.ctrl = event.ctrlKey;
}

/** The key may be released while another window has focus. */
export function releaseKeyboardModifiers(): void {
  keyboardModifiers.shift = keyboardModifiers.ctrl = false;
}
