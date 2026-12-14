"use client";

import { useState } from "react";
import { passwordValidation } from "../lib/passwords";

export default function PasswordForm({ requireCurrent = false, saving, onSave }: {
  requireCurrent?: boolean;
  saving: boolean;
  onSave: (password: string, currentPassword: string) => Promise<void>;
}) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const validation = requireCurrent && !current ? "Enter your current password." : passwordValidation(password, confirmation);
    if (validation) { setError(validation); return; }
    if (requireCurrent && current === password) { setError("Choose a password different from your current password."); return; }
    setError("");
    await onSave(password, current);
  }
  const fields = [
    ...(requireCurrent ? [{ id: "current-password", label: "Current password", value: current, change: setCurrent, autocomplete: "current-password" }] : []),
    { id: "new-password", label: "New password", value: password, change: setPassword, autocomplete: "new-password" },
    { id: "confirm-password", label: "Confirm new password", value: confirmation, change: setConfirmation, autocomplete: "new-password" },
  ];
  return (
    <form onSubmit={submit} noValidate className="mt-6 space-y-4">
      {fields.map(field => (
        <div key={field.id}>
          <label htmlFor={field.id} className="mb-2 block text-sm font-medium text-white/80">{field.label}</label>
          <input id={field.id} name={field.id} type={visible ? "text" : "password"} value={field.value}
            onChange={event => { field.change(event.target.value); setError(""); }} autoComplete={field.autocomplete}
            required disabled={saving} aria-describedby={field.id === "new-password" ? "password-help" : undefined}
            className="w-full rounded-xl border border-white/20 bg-neutral-900 px-4 py-3 text-white outline-none focus:border-sky-300" />
        </div>
      ))}
      <p id="password-help" className="text-sm text-white/70">Use at least 8 characters. Spaces count as part of your password.</p>
      <label className="flex items-center gap-2 text-sm text-white/80">
        <input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} disabled={saving} />
        Show passwords
      </label>
      {error && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <button type="submit" disabled={saving}
        className="w-full rounded-xl bg-white px-4 py-3 font-semibold text-black disabled:opacity-50">
        {saving ? "Saving..." : requireCurrent ? "Change password" : "Save new password"}
      </button>
    </form>
  );
}
