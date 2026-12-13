import { useEffect, useState } from "react";
import {
  PERFORMANCE_AWAKE_KEY,
  PERFORMANCE_SETTINGS_EVENT,
  savedKeepScreenAwake,
  saveKeepScreenAwake,
} from "../utils/performanceSettings";

export function useWakeLock() {
  const [enabled, setEnabled] = useState(savedKeepScreenAwake);
  const [status, setStatus] = useState("Off");
  useEffect(() => {
    const sync = () => setEnabled(savedKeepScreenAwake());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === PERFORMANCE_AWAKE_KEY) sync();
    };
    window.addEventListener(PERFORMANCE_SETTINGS_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PERFORMANCE_SETTINGS_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      setStatus("Off");
      return;
    }
    if (!navigator.wakeLock) {
      setStatus("Unavailable in this browser");
      return;
    }
    let disposed = false;
    let pending = false;
    let lock: WakeLockSentinel | undefined;
    const acquire = async () => {
      if (disposed || pending || lock || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (disposed || document.visibilityState !== "visible") {
          await next.release();
          return;
        }
        lock = next;
        setStatus("Active");
        next.addEventListener("release", () => {
          if (lock === next) lock = undefined;
          if (!disposed) setStatus("Released — tap Retry");
        });
      } catch {
        if (!disposed) setStatus("Unavailable — tap Retry");
      } finally {
        pending = false;
      }
    };
    const visibility = () => {
      if (document.visibilityState === "visible") void acquire();
      else setStatus("Paused while hidden");
    };
    void acquire();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("gigdex-wake-retry", acquire);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("gigdex-wake-retry", acquire);
      void lock?.release().catch(() => {});
    };
  }, [enabled]);
  return {
    enabled,
    status,
    toggle: () => {
      setEnabled((value) => {
        saveKeepScreenAwake(!value);
        return !value;
      });
    },
    retry: () => window.dispatchEvent(new Event("gigdex-wake-retry")),
  };
}
