export type PerformanceReadingMode = "auto" | "scroll" | "pages";
export type PedalPreset = "standard" | "songs" | "single";

export const PERFORMANCE_MODE_KEY = "performance_mode";
export const PERFORMANCE_PEDAL_KEY = "performance_pedal_preset";
export const PERFORMANCE_AWAKE_KEY = "performance_awake";
export const PERFORMANCE_SETTINGS_EVENT = "performance-settings-changed";

const notify = () => window.dispatchEvent(new Event(PERFORMANCE_SETTINGS_EVENT));

export function savedPerformanceMode(): PerformanceReadingMode {
  try {
    const saved = localStorage.getItem(PERFORMANCE_MODE_KEY);
    return saved === "scroll" || saved === "pages" ? saved : "auto";
  } catch {
    return "auto";
  }
}

export function savePerformanceMode(mode: PerformanceReadingMode): void {
  try {
    localStorage.setItem(PERFORMANCE_MODE_KEY, mode);
  } catch {
    /* Optional preference still applies in memory when storage is blocked. */
  }
  notify();
}

export function savedPedalPreset(): PedalPreset {
  try {
    const saved = localStorage.getItem(PERFORMANCE_PEDAL_KEY);
    return saved === "songs" || saved === "single" ? saved : "standard";
  } catch {
    return "standard";
  }
}

export function savePedalPreset(preset: PedalPreset): void {
  try {
    localStorage.setItem(PERFORMANCE_PEDAL_KEY, preset);
  } catch {
    /* Optional preference. */
  }
  notify();
}

export function savedKeepScreenAwake(): boolean {
  try {
    return localStorage.getItem(PERFORMANCE_AWAKE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveKeepScreenAwake(enabled: boolean): void {
  try {
    localStorage.setItem(PERFORMANCE_AWAKE_KEY, String(enabled));
  } catch {
    /* Optional preference. */
  }
  notify();
}
