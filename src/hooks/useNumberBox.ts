import { useState } from 'react';

/**
 * A text box for a stored number, or for none.
 *
 * The text is held here as typed, so "69." or "+" part-way through is not rewritten under the
 * thumb. A number that changes from elsewhere, as when Press catches up with another phone
 * (#562), replaces it, but not while the box has focus: what's typed there wins, and only a
 * box left without typing takes the new number.
 */
export function useNumberBox({
  stored,
  parse,
  format = String,
  onChange,
}: {
  stored: number | null | undefined;
  /** The number some typed text means, or null for none. */
  parse: (text: string) => number | null;
  format?: (value: number) => string;
  onChange: (value: number | null) => void;
}) {
  const written = (value: number | null | undefined) => (value == null ? '' : format(value));
  const shown = written(stored);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  const [last, setLast] = useState(shown);

  if (!focused && shown !== last) {
    setLast(shown);
    // Text that means what's stored now was typed here, however it's written.
    if (written(parse(text)) !== shown) setText(shown);
  }

  return {
    text,
    setText,
    /** For the text input. */
    input: {
      value: text,
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      onChangeText: (next: string) => {
        setText(next);
        onChange(parse(next));
      },
    },
  };
}
