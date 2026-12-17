export function scheduleCaptionWork(task: Promise<unknown>): void {
  void task.catch((error) => {
    console.error("caption background work failed:", error);
  });

  void import("@vercel/functions")
    .then((mod) => {
      if (typeof mod.waitUntil === "function") mod.waitUntil(task);
    })
    .catch(() => {
      // Local and test runs continue without waitUntil.
    });
}
