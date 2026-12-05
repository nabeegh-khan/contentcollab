// The password input with a Show/Hide button beside it (D49). The parent owns `shown`, so it can hide
// the password again on submit. The same input switches type, so its value and caret stay put.
import { useId } from "react";

export default function PasswordField({ value, onChange, autoComplete, shown, onToggle }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Password</label>
      <div className="password-row">
        <input
          id={id}
          type={shown ? "text" : "password"}
          name="password"
          value={value}
          autoComplete={autoComplete}
          spellCheck="false"
          autoCapitalize="none"
          required
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="password-toggle"
          aria-controls={id}
          aria-label={shown ? "Hide password" : "Show password"}
          onClick={onToggle}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}
