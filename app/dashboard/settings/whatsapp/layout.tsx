import { enforceShell } from "@/lib/clinicShellGate";

// Premium pages: a Free India clinic is sent to the Queue (lib/clinicShell.ts).
export default async function ShellGatedLayout({ children }: { children: React.ReactNode }) {
  await enforceShell();
  return children;
}
