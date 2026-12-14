"use client";

import { signOut } from "../sign-in-actions";

export function SignOutButton({ label, className, buttonClassName }: {
  label: string;
  className?: string;
  buttonClassName?: string;
}) {
  return <form className={className} action={signOut} onSubmit={() => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("planned-picks:")) localStorage.removeItem(key);
      }
    } catch { /* Picks are optional when tab storage is unavailable. */ }
  }}>
    <button className={buttonClassName}>{label}</button>
  </form>;
}
