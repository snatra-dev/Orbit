"use client";

import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Retries now, and automatically when the connection comes back. */
export function RetryButton() {
  useEffect(() => {
    const back = () => window.location.replace("/today");
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);
  return (
    <Button onClick={() => window.location.replace("/today")}>
      <RotateCw aria-hidden />
      Try again
    </Button>
  );
}
