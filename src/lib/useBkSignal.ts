// useBkSignal — sambung ke sinyal realtime server (SSE). Server hanya bilang "ada perubahan";
// layar lalu memuat ulang datanya sendiri lewat onSignal. Bila sinyal putus / tertahan proxy,
// layar memakai polling cadangan yang lebih lambat (fallbackOffMs). Saat sinyal aktif, cadangan
// dijarangkan ke fallbackOnMs supaya hemat egress.
import { useEffect, useRef } from "react";

type Opts = {
  url: string;
  headers: () => Record<string, string>;
  onSignal: () => void;
  fallbackOffMs?: number;
  fallbackOnMs?: number;
  enabled?: boolean;
};

export function useBkSignal({ url, headers, onSignal, fallbackOffMs = 20000, fallbackOnMs = 90000, enabled = true }: Opts) {
  const sigRef = useRef(onSignal);
  const hdrRef = useRef(headers);
  sigRef.current = onSignal;
  hdrRef.current = headers;

  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let on = false;
    let ctl: AbortController | null = null;
    let debT: ReturnType<typeof setTimeout> | null = null;
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const fire = () => {
      if (stop || document.hidden) return;
      try {
        sigRef.current();
      } catch {
        /* abaikan */
      }
    };
    const kick = () => {
      if (debT) clearTimeout(debT);
      debT = setTimeout(fire, 300);
    };
    const loop = async () => {
      let fails = 0;
      while (!stop) {
        if (document.hidden) {
          on = false;
          await sleep(2000);
          continue;
        }
        const ac = new AbortController();
        ctl = ac;
        let beat = Date.now();
        let bye = false;
        const wd = setInterval(() => {
          if (Date.now() - beat > 50000) ac.abort();
        }, 10000);
        try {
          const r = await fetch(url, { headers: hdrRef.current(), signal: ac.signal });
          if (!r.ok || !r.body) throw new Error("stream " + r.status);
          const reader = r.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            beat = Date.now();
            buf += dec.decode(value, { stream: true });
            let i: number;
            while ((i = buf.indexOf("\n\n")) >= 0) {
              const blk = buf.slice(0, i);
              buf = buf.slice(i + 2);
              const m = /^event: *(.+)$/m.exec(blk);
              const name = m ? m[1].trim() : "";
              if (name === "hello") {
                on = true;
                fails = 0;
                kick(); // kejar perubahan selama sinyal sempat putus
              } else if (name === "change") kick();
              else if (name === "bye") bye = true;
            }
          }
        } catch {
          /* putus / dibatalkan: coba lagi di bawah */
        } finally {
          clearInterval(wd);
          on = false;
        }
        if (stop) break;
        if (bye) {
          await sleep(300);
          continue;
        }
        fails++;
        await sleep(Math.min(30000, 1000 * Math.pow(2, Math.min(fails, 5))));
      }
    };
    void loop();
    const every = Math.max(1, Math.round(fallbackOnMs / fallbackOffMs));
    let n = 0;
    const t = setInterval(() => {
      n++;
      if (on && n % every !== 0) return;
      fire();
    }, fallbackOffMs);
    const onVis = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      if (debT) clearTimeout(debT);
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      try {
        ctl?.abort();
      } catch {
        /* abaikan */
      }
    };
  }, [url, enabled, fallbackOffMs, fallbackOnMs]);
}
