import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

interface KoreksiEntry {
  id: number;
  yl_id: string;
  tgl: string;
  sesi: string;
  cust_id: string;
  field: string;
  value: number | string;
  old_value: number | string | null;
  oleh: string | null;
  created_at: string;
  status: "menunggu" | "diterapkan" | "dilewati";
}

interface ViewerMessage {
  type?: string;
  state?: Record<string, unknown> | null;
  koreksi?: KoreksiEntry[];
  allowKoreksi?: boolean;
}

function BkViewerRoot() {
  const [viewerState, setViewerState] = useState<Record<string, unknown> | null>(null);
  const [koreksiList, setKoreksiList] = useState<KoreksiEntry[]>([]);
  const [allowKoreksi, setAllowKoreksi] = useState(false);
  const [hasReceived, setHasReceived] = useState(false);

  useEffect(() => {
    const onMessage = (event: MessageEvent<ViewerMessage>) => {
      if (event.origin !== window.location.origin) return;
      if (window.parent && window.parent !== window && event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "BK_VIEWER_SET_STATE") {
        setViewerState(msg.state && typeof msg.state === "object" ? msg.state : {});
        if (Array.isArray(msg.koreksi)) {
          setKoreksiList(msg.koreksi);
        }
        if (typeof msg.allowKoreksi === "boolean") {
          setAllowKoreksi(msg.allowKoreksi);
        }
        setHasReceived(true);
      } else if (msg.type === "BK_VIEWER_SET_KOREKSI") {
        if (Array.isArray(msg.koreksi)) {
          setKoreksiList(msg.koreksi);
        }
      }
    };

    window.addEventListener("message", onMessage);
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "BK_VIEWER_READY" }, window.location.origin);
      }
    } catch {
      // Abaikan jika tidak berada dalam iframe
    }
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const handleTapKoreksi = (payload: Record<string, unknown>) => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          { type: "BK_VIEWER_TAP_CELL", payload },
          window.location.origin
        );
      }
    } catch {
      // Abaikan jika tidak berada dalam iframe
    }
  };

  if (!hasReceived) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F4F5F7] text-slate-600 p-6 text-center">
        <div className="w-8 h-8 rounded-full border-3 border-red-700 border-t-transparent animate-spin mb-3" />
        <p className="text-xs font-semibold">Menyiapkan tampilan Buku Kunjung...</p>
      </div>
    );
  }

  return (
    <App
      viewerState={viewerState}
      readOnly={true}
      allowKoreksi={allowKoreksi}
      koreksiList={koreksiList}
      onTapKoreksi={handleTapKoreksi}
    />
  );
}

createRoot(document.getElementById("root")!).render(<BkViewerRoot />);
