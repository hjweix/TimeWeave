import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

export function CrossWindowRefresh() {
  const client = useQueryClient();
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("timeweave-data-changes");
    channel.onmessage = () => { void client.invalidateQueries(); };
    const unsubscribe = client.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") channel.postMessage("changed");
    });
    return () => { unsubscribe(); channel.close(); };
  }, [client]);
  return null;
}
