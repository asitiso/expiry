const GS = '\u001d';
const punctuation = {
  Backquote: ['`', '~'], Minus: ['-', '_'], Equal: ['=', '+'],
  BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
  Semicolon: [';', ':'], Quote: ["'", '"'], Comma: [',', '<'],
  Period: ['.', '>'], Slash: ['/', '?'], Space: [' ', ' ']
};

function scannerCharacter(event) {
  if (event.key?.length === 1 && /^[\x20-\x7e]$/.test(event.key)) return event.key;
  if (event.key?.length > 1 && !['Process', 'Unidentified'].includes(event.key)) return null;
  if (/^Key[A-Z]$/.test(event.code)) {
    const upper = Boolean(event.shiftKey) !== Boolean(event.getModifierState?.('CapsLock'));
    const letter = event.code.slice(3);
    return upper ? letter : letter.toLowerCase();
  }
  if (/^Digit[0-9]$/.test(event.code)) {
    const digit = event.code.slice(5);
    return event.shiftKey ? ')!@#$%^&*('[Number(digit)] : digit;
  }
  if (/^Numpad[0-9]$/.test(event.code)) return event.code.slice(6);
  return punctuation[event.code]?.[Number(Boolean(event.shiftKey))] ?? null;
}

// A read-only capture field prevents Windows IME from composing scanner letters.
// Physical key codes still arrive, while ordinary product fields keep their IME.
export function bindScannerInput(input, { onSubmit, isBusy }) {
  input.readOnly = true;
  function replace(text, start = input.selectionStart, end = input.selectionEnd) {
    input.setRangeText(text, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.addEventListener('paste', event => {
    event.preventDefault();
    if (!isBusy()) replace(event.clipboardData?.getData('text/plain') || '');
  });
  input.addEventListener('cut', event => {
    event.preventDefault();
    if (!isBusy() && event.clipboardData) {
      event.clipboardData.setData('text/plain', input.value.slice(input.selectionStart, input.selectionEnd));
      replace('');
    }
  });
  input.addEventListener('keydown', event => {
    if (isBusy()) return;
    const control = event.ctrlKey && !event.altKey && !event.metaKey;
    const separator = event.key === GS || event.key === 'GroupSeparator'
      || (control && (event.key === ']' || event.code === 'BracketRight'));
    if (separator) {
      event.preventDefault();
      replace(GS);
      return;
    }
    const returnKey = event.key === 'Enter' || ['Enter', 'NumpadEnter'].includes(event.code)
      || (control && (['KeyM', 'KeyJ'].includes(event.code) || /^[mj]$/i.test(event.key)));
    const tabSuffix = (event.key === 'Tab' || event.code === 'Tab')
      && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
      && /^(?:u?\]d\d|[dc]?\]E\d|j?\]C\d|\(\d{2,4}\)\S|(?:01|02)\d{14}|\d{8}$|\d{12,14}$)/i.test(input.value.trim());
    if (returnKey || tabSuffix) {
      event.preventDefault();
      onSubmit(event);
      return;
    }
    if (!event.altKey && !event.metaKey && ['Backspace', 'Delete'].includes(event.key)) {
      event.preventDefault();
      let start = input.selectionStart, end = input.selectionEnd;
      if (start === end) {
        if (event.key === 'Backspace') start = control ? 0 : Math.max(0, start - 1);
        else end = control ? input.value.length : Math.min(input.value.length, end + 1);
      }
      replace('', start, end);
      return;
    }
    // Leave Ctrl+A/C/V/X and navigation keys to the browser.
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const character = scannerCharacter(event);
    if (character !== null) {
      event.preventDefault();
      replace(character);
    }
  });
}
