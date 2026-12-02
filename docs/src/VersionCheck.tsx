/**
 * Shows a "new version available" banner when the portal has been redeployed
 * since this tab loaded. The portal is a single-page app, so an open tab keeps
 * running the code it first loaded until it's refreshed.
 */
import { useEffect, useState } from "react";

const ENTRY_RE = /entry\.client-[\w-]+\.js/;

const loadedEntry = () =>
  typeof document === "undefined"
    ? null
    : [...document.scripts].map((s) => s.src.match(ENTRY_RE)?.[0]).find(Boolean) ?? null;

export function VersionCheck() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const current = loadedEntry();
    if (!current) return;
    const check = async () => {
      try {
        const html = await (await fetch(`/?v=${Date.now()}`, { cache: "no-store" })).text();
        const latest = html.match(ENTRY_RE)?.[0];
        if (latest && latest !== current) setStale(true);
      } catch {
        /* offline or blocked: try again later */
      }
    };
    const id = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, []);

  if (!stale) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border bg-card px-4 py-2 text-sm shadow-lg">
      <span>A new version of the portal is available.</span>
      <button
        className="rounded-md bg-primary px-3 py-1 text-primary-foreground"
        onClick={() => window.location.reload()}
      >
        Refresh
      </button>
    </div>
  );
}
