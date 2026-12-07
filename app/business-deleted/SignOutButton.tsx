"use client";
import { signOut } from "next-auth/react";

export function SignOutButton() {
  return (
    <button type="button" onClick={() => signOut({ callbackUrl: "/login" })} className="mt-5 inline-flex items-center justify-center min-h-11 px-5 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700">
      Sign out
    </button>
  );
}
