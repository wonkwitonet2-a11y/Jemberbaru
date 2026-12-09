import { lazy, type ComponentType } from "react";

const RELOAD_STORAGE_KEY = "joss_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 15000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const delays = [250, 700];
    let lastError: unknown;

    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (attempt < delays.length) {
          await sleep(delays[attempt]);
        }
      }
    }

    if (typeof window !== "undefined") {
      try {
        const lastReload = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || "0");
        const now = Date.now();
        if (!lastReload || now - lastReload > RELOAD_COOLDOWN_MS) {
          window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      } catch {
        // sessionStorage may be unavailable; fall through and throw error cleanly
      }
    }

    throw lastError;
  });
}
