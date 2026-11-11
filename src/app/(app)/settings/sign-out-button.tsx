"use client";

import { LogOut } from "lucide-react";
import { useSignOut } from "@/components/shell/user-menu";
import { Button } from "@/components/ui/button";

export function SignOutButton() {
  const { signOut, pending } = useSignOut();
  return (
    <Button variant="outline" disabled={pending} onClick={signOut}>
      <LogOut aria-hidden />
      Sign out
    </Button>
  );
}
