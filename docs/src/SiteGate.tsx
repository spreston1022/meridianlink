/**
 * Shared username/password screen in front of the whole portal (demo only).
 * The gateway holds the credentials (ML_SITE_USERNAME / ML_SITE_PASSWORD) and
 * says whether the gate is on; when it is off this renders nothing.
 *
 * It hides the portal from people without the password. Real access control
 * is still the personal login, which the gateway checks on every call.
 */
import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { GATEWAY_URL } from "./partner-context";

const KEY = "ml-site-pass";

const read = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};
const write = (v: string | null) => {
  try {
    v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
};

export function SiteGate() {
  // "checking" covers the page until the gateway answers, so nothing flashes.
  const [state, setState] = useState<"checking" | "locked" | "open">("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const token = read();
    fetch(`${GATEWAY_URL}/portal/site-gate`, { headers: token ? { "x-ml-site-token": token } : {} })
      .then((r) => r.json())
      .then((b: { enabled: boolean; valid: boolean }) => {
        if (!b.enabled || b.valid) return setState("open");
        write(null);
        setState("locked");
      })
      .catch(() => setState(token ? "open" : "locked"));
  }, []);

  useEffect(() => {
    if (state === "open") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [state]);

  if (state === "open" || typeof document === "undefined") return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`${GATEWAY_URL}/portal/site-gate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const b = await r.json().catch(() => ({}));
      if (r.ok) {
        write(b.token || null);
        setState("open");
      } else if (r.status === 429) {
        setError("Too many attempts. Wait a minute and try again.");
      } else {
        setError(b.detail ?? "That username and password don't match.");
      }
    } catch {
      setError("Couldn't reach the portal. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const field =
    "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring";

  return createPortal(
    <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-background p-4">
      {state === "locked" && (
        <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-border bg-card p-8 shadow-lg">
          <img src="/ml-wordmark-light.svg" alt="MeridianLink" className="mb-6 h-8 dark:hidden" />
          <img src="/ml-wordmark-dark.svg" alt="MeridianLink" className="mb-6 hidden h-8 dark:block" />
          <h1 className="mb-1 text-lg font-semibold text-foreground">Partner Portal preview</h1>
          <p className="mb-6 text-sm text-muted-foreground">Enter the username and password you were given.</p>
          <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="ml-gate-user">
            Username
          </label>
          <input
            id="ml-gate-user"
            className={`${field} mb-4`}
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="ml-gate-pass">
            Password
          </label>
          <input
            id="ml-gate-pass"
            type="password"
            className={`${field} mb-4`}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && <p className="mb-4 text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="submit"
            disabled={busy || !username || !password}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Checking…" : "Continue"}
          </button>
        </form>
      )}
    </div>,
    document.body,
  );
}
