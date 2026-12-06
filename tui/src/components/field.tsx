import { color } from '../theme.js';

interface FieldProps {
  label: string;
  value: string;
  placeholder?: string;
  focused: boolean;
  onInput: (value: string) => void;
  onSubmit: () => void;
}

/** A labelled one-line input; Enter submits. */
export function Field({ label, value, placeholder, focused, onInput, onSubmit }: FieldProps) {
  return (
    <box
      border
      borderStyle="rounded"
      borderColor={focused ? color.focus : color.muted}
      title={label}
      height={3}
    >
      <input
        value={value}
        placeholder={placeholder}
        focused={focused}
        onInput={onInput}
        onSubmit={onSubmit}
      />
    </box>
  );
}
