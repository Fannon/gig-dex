import { describe, expect, it } from "vitest";
import { formatDuration, parseDurationSeconds, summarizeSetlistPacing } from "./setlistPacing";

describe("setlistPacing", () => {
  it("parses mm:ss and hh:mm:ss durations and formats totals", () => {
    expect(parseDurationSeconds("3:45")).toBe(225);
    expect(parseDurationSeconds("1:05:00")).toBe(3900);
    expect(parseDurationSeconds("bad")).toBeNull();
    expect(formatDuration(225)).toBe("3:45");
    expect(formatDuration(3900)).toBe("1h 05m");
  });

  it("falls back to ~3:30 per song without duration and collects BPM pacing", () => {
    const summary = summarizeSetlistPacing([
      { tempo: 120, duration: "4:00", content: "" },
      { tempo: 72, content: "{duration: 3:30}" },
      { content: "{tempo: 96}\n[G]Line" },
    ]);
    expect(summary.totalSeconds).toBe(240 + 210 + 210);
    expect(summary.estimatedCount).toBe(1);
    expect(summary.formattedDuration).toBe("~11:00");
    expect(summary.knownTempos).toEqual([120, 72, 96]);
    expect(summary.bpmRange).toEqual([72, 120]);
  });
});
