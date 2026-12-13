import type { Song } from "../db";
import { isValidTempo } from "./tempo";

export const DEFAULT_SONG_DURATION_SECONDS = 210; // ~3:30 fallback when {duration} is absent

const durationDirective = /\{\s*duration\s*:\s*([^}]+?)\s*\}/i;
const tempoDirective = /\{\s*(?:tempo|bpm)\s*:\s*(\d+)\s*\}/i;

/** Parse mm:ss, hh:mm:ss, or plain seconds into total seconds, or null if unreadable. */
export function parseDurationSeconds(value: string | undefined): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  const parts = raw.split(":").map((part) => Number(part.trim()));
  if (parts.every((n) => Number.isFinite(n) && n >= 0)) {
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 1 && parts[0] > 0) return parts[0] < 30 ? Math.round(parts[0] * 60) : Math.round(parts[0]);
  }
  return null;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export interface SetlistPacingSummary {
  totalSeconds: number;
  formattedDuration: string;
  estimatedCount: number;
  tempos: (number | null)[];
  knownTempos: number[];
  bpmRange: [number, number] | null;
}

export function summarizeSetlistPacing(
  songs: (Pick<Song, "tempo" | "duration" | "content"> | undefined)[],
): SetlistPacingSummary {
  let totalSeconds = 0;
  let estimatedCount = 0;
  const tempos: (number | null)[] = [];
  const knownTempos: number[] = [];

  for (const song of songs) {
    const rawDuration = song?.duration ?? durationDirective.exec(song?.content ?? "")?.[1];
    const parsed = parseDurationSeconds(rawDuration);
    if (parsed !== null) {
      totalSeconds += parsed;
    } else {
      totalSeconds += DEFAULT_SONG_DURATION_SECONDS;
      estimatedCount++;
    }

    const rawTempo = song?.tempo ?? Number(tempoDirective.exec(song?.content ?? "")?.[1]);
    if (isValidTempo(rawTempo)) {
      tempos.push(rawTempo);
      knownTempos.push(rawTempo);
    } else {
      tempos.push(null);
    }
  }

  const bpmRange: [number, number] | null = knownTempos.length
    ? [Math.min(...knownTempos), Math.max(...knownTempos)]
    : null;

  return {
    totalSeconds,
    formattedDuration: `${estimatedCount > 0 ? "~" : ""}${formatDuration(totalSeconds)}`,
    estimatedCount,
    tempos,
    knownTempos,
    bpmRange,
  };
}
