/**
 * Technical training gate (journey stage 3). Stored per browser for the POC.
 *
 * Each module ends with <ModuleRead id="…" />, which records the module as read
 * only once the partner has scrolled to the end of it. "Mark training
 * complete" stays disabled until every module is read, and the onboarding
 * form won't submit until training is complete. In production this would be
 * recorded server-side (or by the LMS hosting video modules).
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "zudoku/components";

export const TRAINING_KEY = "ml-training-completed";
export const MODULES = [
  { id: "marketplace-apis", title: "Module 1: Marketplace APIs", path: "/training/marketplace-apis" },
  { id: "implementation-process", title: "Module 2: Implementation process", path: "/training/implementation-process" },
  { id: "integration-patterns", title: "Module 3: Integration patterns", path: "/training/integration-patterns" },
];
const readKey = (id: string) => `ml-training-read:${id}`;

const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
};

export const isModuleRead = (id: string) => !!get(readKey(id));
export const modulesRead = () => MODULES.filter((m) => isModuleRead(m.id)).map((m) => m.id);
export const isTrainingComplete = () => !!get(TRAINING_KEY) && modulesRead().length === MODULES.length;

/** Placed at the very end of a module: marks it read once it scrolls into view. */
export function ModuleRead({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(false);
  useEffect(() => {
    setRead(isModuleRead(id));
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        put(readKey(id), new Date().toISOString());
        setRead(true);
        window.dispatchEvent(new Event("ml-training-progress"));
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [id]);
  const next = MODULES[MODULES.findIndex((m) => m.id === id) + 1];
  return (
    <div ref={ref} className="my-6 rounded-lg border p-4 text-sm">
      {read ? "✅ Module read." : "Scroll to the end of the module to mark it read."}
      {next && (
        <>
          {" "}
          Next: <a className="underline" href={next.path}>{next.title}</a>
        </>
      )}
    </div>
  );
}

/** Checklist of modules, used on the last module and on the onboarding page. */
export function TrainingChecklist() {
  const [read, setRead] = useState<string[]>([]);
  useEffect(() => {
    const update = () => setRead(modulesRead());
    update();
    window.addEventListener("ml-training-progress", update);
    window.addEventListener("focus", update);
    return () => {
      window.removeEventListener("ml-training-progress", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return (
    <ul className="!my-0 list-none space-y-1 !pl-0 text-sm">
      {MODULES.map((m) => (
        <li key={m.id}>
          {read.includes(m.id) ? "✅" : "⬜️"}{" "}
          <a className="underline" href={m.path}>
            {m.title}
          </a>
          {!read.includes(m.id) && <span className="text-muted-foreground"> · not read to the end yet</span>}
        </li>
      ))}
    </ul>
  );
}

export function TrainingComplete() {
  const [done, setDone] = useState(false);
  const [read, setRead] = useState<string[]>([]);
  useEffect(() => {
    const update = () => {
      setDone(isTrainingComplete());
      setRead(modulesRead());
    };
    update();
    window.addEventListener("ml-training-progress", update);
    return () => window.removeEventListener("ml-training-progress", update);
  }, []);
  const allRead = read.length === MODULES.length;
  return (
    <div className="my-6 space-y-3 rounded-lg border p-4">
      {done ? (
        <span className="text-sm">
          ✅ Training completed. Continue to <a className="underline" href="/onboarding">Onboarding</a> to request sandbox access.
        </span>
      ) : (
        <>
          <TrainingChecklist />
          <div className="flex items-center gap-3">
            <Button
              disabled={!allRead}
              onClick={() => {
                put(TRAINING_KEY, new Date().toISOString());
                setDone(true);
              }}
            >
              Mark training complete
            </Button>
            {!allRead && <span className="text-sm text-muted-foreground">Read every module to the end first.</span>}
          </div>
        </>
      )}
    </div>
  );
}
