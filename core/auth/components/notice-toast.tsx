"use client";

// Shows a one-off notice from the URL (`/login?notice=signed-out`) as a success toast, then
// removes the parameter so a reload does not show it again.
import { useEffect, useRef } from "react";

import { toast } from "@/core/ui/toast";

export function NoticeToast({ message }: { message: string }) {
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) return;
    shown.current = true;
    toast.add({ title: message, type: "success" });
    const url = new URL(window.location.href);
    url.searchParams.delete("notice");
    window.history.replaceState(window.history.state, "", url);
  }, [message]);
  return null;
}
