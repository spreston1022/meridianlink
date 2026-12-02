/** Marks the technical training as complete (journey stage 3). Stored per browser for the POC. */
import { useEffect, useState } from "react";
import { Button } from "zudoku/components";

export const TRAINING_KEY = "ml-training-completed";

export const isTrainingComplete = () => {
  try {
    return !!localStorage.getItem(TRAINING_KEY);
  } catch {
    return false;
  }
};

export function TrainingComplete() {
  const [done, setDone] = useState(false);
  useEffect(() => setDone(isTrainingComplete()), []);
  return (
    <div className="my-6 flex items-center gap-3 rounded-lg border p-4">
      {done ? (
        <span className="text-sm">✅ Training completed. Continue to <a className="underline" href="/sandbox">Sandbox lenders</a> to request a sandbox lender.</span>
      ) : (
        <>
          <span className="text-sm">Finished all modules?</span>
          <Button
            onClick={() => {
              try {
                localStorage.setItem(TRAINING_KEY, new Date().toISOString());
              } catch {
                /* ignore */
              }
              setDone(true);
            }}
          >
            Mark training complete
          </Button>
        </>
      )}
    </div>
  );
}
