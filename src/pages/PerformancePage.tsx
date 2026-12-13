import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ActionIcon } from "../components/ActionIcon";
import { SongView, type SongViewHandle } from "../components/SongView";
import { TempoIndicator } from "../components/TempoIndicator";
import { getSetlist, getSongs, type Setlist, type Song, updateSetlist, updateSong } from "../db";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import { useWakeLock } from "../hooks/useWakeLock";
import { blockPwaUpdate } from "../pwa/lifecycle";
import { extractMetadata } from "../utils/chordEngine";
import { EditConflict } from "../utils/editConflict";
import {
  PERFORMANCE_MODE_KEY,
  PERFORMANCE_PEDAL_KEY,
  PERFORMANCE_SETTINGS_EVENT,
  type PedalPreset,
  type PerformanceReadingMode,
  savedPedalPreset,
  savedPerformanceMode,
} from "../utils/performanceSettings";
import {
  entrySetting,
  occurrenceSettings,
  requireSameSetlistEntries,
  songSettingDetails,
  wrapTranspose,
} from "../utils/setlistSettings";
import { isValidTempo, tempoMeter, withSongTime } from "../utils/tempo";
import "./PerformancePage.scss";

export const PerformancePage = () => {
  const { id, listId } = useParams();
  const { state: navigationState } = useLocation();
  const [tempoRunning, setTempoRunning] = useState(true);
  const [params, setParams] = useSearchParams();
  const requestedIndex = params.has("occurrence") ? Number(params.get("occurrence")) : undefined;
  const requested = useRef(requestedIndex);
  requested.current = requestedIndex;
  const awake = useWakeLock();
  useEffect(() => blockPwaUpdate("performance"), []);
  const root = useRef<HTMLDivElement>(null);
  const [setlist, setSetlist] = useState<Setlist>();
  const [songs, setSongs] = useState<(Song | undefined)[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<PerformanceReadingMode>(savedPerformanceMode);
  const [jumperOpen, setJumperOpen] = useState(false);
  const jumperDialog = useRef<HTMLDialogElement>(null);
  const [jumperFocus, setJumperFocus] = useState(0);
  const [jumpDigits, setJumpDigits] = useState("");
  const jumpDigitsRef = useRef("");
  const jumpTimer = useRef<number | null>(null);
  const songViewRef = useRef<SongViewHandle | null>(null);
  const [pedalPreset, setPedalPreset] = useState<PedalPreset>(savedPedalPreset);
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined);
  const [savingMeter, setSavingMeter] = useState(false);
  const [controls, setControls] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => {
      setMode(savedPerformanceMode());
      setPedalPreset(savedPedalPreset());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === PERFORMANCE_MODE_KEY || event.key === PERFORMANCE_PEDAL_KEY) sync();
    };
    window.addEventListener(PERFORMANCE_SETTINGS_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PERFORMANCE_SETTINGS_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const sessionKey = `performance:${listId ?? id}`;
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      const list = listId ? await getSetlist(listId) : undefined;
      if (listId && !list) throw new Error("Setlist not found.");
      const ids = list?.songIds ?? (id ? [id] : []);
      const ordered = await getSongs(ids);
      if (cancelled) return;
      setSongs(ordered);
      setTempoRunning(true);
      setSetlist(list);
      setOrder(ids);
      let saved = 0;
      try {
        const stored = JSON.parse(localStorage.getItem(sessionKey) ?? "null");
        if (stored?.order === JSON.stringify(ids)) saved = stored.index;
      } catch {
        /* Ignore stale preferences. */
      }
      if (requested.current !== undefined && Number.isInteger(requested.current)) saved = requested.current;
      setIndex(Number.isInteger(saved) ? Math.max(0, Math.min(ids.length - 1, saved)) : 0);
      setLoading(false);
    };
    void load().catch((error) => {
      if (!cancelled) {
        setError(error.message);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id, listId, sessionKey]);
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  const jumpTo = useCallback(
    (target: number) => {
      const next = Math.max(0, Math.min(songs.length - 1, target));
      setIndex(next);
      if (next !== index) setTempoRunning(true);
      if (params.has("occurrence")) setParams({ occurrence: String(next) }, { replace: true, state: navigationState });
      try {
        localStorage.setItem(sessionKey, JSON.stringify({ order: JSON.stringify(order), index: next }));
      } catch {
        /* Optional preference. */
      }
    },
    [songs.length, index, params, setParams, sessionKey, order, navigationState],
  );
  const move = useCallback((delta: number) => jumpTo(index + delta), [jumpTo, index]);
  const triggerPedal = useCallback(
    (delta: -1 | 1) => {
      if (pedalPreset !== "songs" && songViewRef.current?.stepPage(delta)) return;
      move(delta);
    },
    [pedalPreset, move],
  );
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        jumperOpen ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      if (event.key.toLowerCase() === "j" && listId && order.length > 0) {
        event.preventDefault();
        setJumperOpen(true);
        return;
      }
      if (event.key === "PageDown") {
        event.preventDefault();
        triggerPedal(1);
        return;
      }
      if (event.key === "PageUp") {
        event.preventDefault();
        triggerPedal(-1);
        return;
      }
      if (pedalPreset === "single") {
        const focusedInteractive = event.target instanceof HTMLElement && event.target.closest("button, a, summary");
        if (event.key === " " && !focusedInteractive) {
          event.preventDefault();
          triggerPedal(event.shiftKey ? -1 : 1);
          return;
        }
        if (event.key === "Backspace" && !focusedInteractive) {
          event.preventDefault();
          triggerPedal(-1);
          return;
        }
      }
      const delta = ["ArrowRight", "ArrowDown"].includes(event.key)
        ? 1
        : ["ArrowLeft", "ArrowUp"].includes(event.key)
          ? -1
          : 0;
      if (delta) {
        event.preventDefault();
        move(delta);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [move, triggerPedal, pedalPreset, jumperOpen, listId, order.length]);
  useEffect(() => {
    const dialog = jumperDialog.current;
    if (jumperOpen) {
      if (dialog && !dialog.open) dialog.showModal();
      setJumperFocus(index);
      requestAnimationFrame(() => {
        const btn = dialog?.querySelectorAll<HTMLButtonElement>(".performance-page__jumper-select")[index];
        btn?.focus({ preventScroll: true });
        btn?.scrollIntoView({ block: "nearest" });
      });
    } else {
      if (dialog?.open) dialog.close();
      jumpDigitsRef.current = "";
      setJumpDigits("");
      if (jumpTimer.current !== null) {
        window.clearTimeout(jumpTimer.current);
        jumpTimer.current = null;
      }
    }
  }, [jumperOpen, index]);
  useEffect(() => {
    if (!jumperOpen || order.length === 0) return;
    const clearBuffer = () => {
      if (jumpTimer.current !== null) {
        window.clearTimeout(jumpTimer.current);
        jumpTimer.current = null;
      }
      jumpDigitsRef.current = "";
      setJumpDigits("");
    };
    const commitJump = (raw: string) => {
      const n = Number(raw);
      clearBuffer();
      if (Number.isInteger(n) && n >= 1 && n <= order.length) {
        jumpTo(n - 1);
        setJumperOpen(false);
      }
    };
    const moveFocus = (delta: number) => {
      setJumperFocus((prev) => {
        const next = (prev + delta + order.length) % order.length;
        requestAnimationFrame(() => {
          const btn = jumperDialog.current?.querySelectorAll<HTMLButtonElement>(".performance-page__jumper-select")[
            next
          ];
          btn?.focus({ preventScroll: true });
          btn?.scrollIntoView({ block: "nearest" });
        });
        return next;
      });
    };
    const onJumperKey = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      if (event.key.toLowerCase() === "j") {
        event.preventDefault();
        setJumperOpen(false);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveFocus(1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveFocus(-1);
        return;
      }
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        if (jumpDigitsRef.current === "" && event.key === "0") return;
        const next = `${jumpDigitsRef.current}${event.key}`;
        const n = Number(next);
        if (n > order.length) {
          // If the appended digit overflows, treat it as a fresh single-digit jump when valid.
          const fallback = Number(event.key);
          if (fallback >= 1 && fallback <= order.length) {
            if (fallback * 10 <= order.length) {
              if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
              jumpDigitsRef.current = event.key;
              setJumpDigits(event.key);
              jumpTimer.current = window.setTimeout(() => commitJump(event.key), 450);
            } else {
              commitJump(event.key);
            }
          } else {
            clearBuffer();
          }
          return;
        }
        if (n * 10 <= order.length) {
          if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
          jumpDigitsRef.current = next;
          setJumpDigits(next);
          jumpTimer.current = window.setTimeout(() => commitJump(next), 450);
        } else {
          commitJump(next);
        }
        return;
      }
      if (event.key === "Enter") {
        if (jumpDigitsRef.current) {
          event.preventDefault();
          commitJump(jumpDigitsRef.current);
          return;
        }
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (
          target?.closest(
            ".performance-page__jumper-edit, .performance-page__jumper-controls, .performance-page__options-heading button",
          )
        )
          return;
        event.preventDefault();
        jumpTo(jumperFocus);
        setJumperOpen(false);
        return;
      }
      if (event.key === "Backspace" && jumpDigitsRef.current) {
        event.preventDefault();
        if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
        const trimmed = jumpDigitsRef.current.slice(0, -1);
        jumpDigitsRef.current = trimmed;
        setJumpDigits(trimmed);
        if (trimmed) jumpTimer.current = window.setTimeout(() => commitJump(trimmed), 450);
      }
    };
    window.addEventListener("keydown", onJumperKey);
    return () => {
      window.removeEventListener("keydown", onJumperKey);
      if (jumpTimer.current !== null) {
        window.clearTimeout(jumpTimer.current);
        jumpTimer.current = null;
      }
    };
  }, [jumperOpen, order.length, jumpTo, jumperFocus]);
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (root.current?.requestFullscreen) await root.current.requestFullscreen();
      else setError("Fullscreen is unavailable in this browser. Performance mode still works.");
    } catch {
      setError("Fullscreen could not start. Performance mode still works.");
    }
  };
  const song = songs[index];
  const [readingTranspose, setReadingTranspose] = useState(0);
  const [bypassedTranspose, setBypassedTranspose] = useState<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Song identity resets temporary performance transpose and bypass.
  useEffect(() => {
    setReadingTranspose(song?.defaultTranspose ?? 0);
    setBypassedTranspose(null);
  }, [song?.id, song?.defaultTranspose, index]);
  const metadata = song ? extractMetadata(song.content) : undefined;
  const sourceCapo = metadata?.capo && metadata.capo > 0 ? metadata.capo : undefined;
  const subtitle = song?.subtitle?.trim() || metadata?.subtitle;
  const [{ chordMode }] = useReadingPreferences();
  const { key, transpose } = songSettingDetails(
    song,
    setlist ? setlist.songSettings?.[index] : { transpose: readingTranspose },
    chordMode,
  );
  const saveOccurrenceTranspose = (position: number, nextTranspose: number) => {
    const targetSong = songs[position];
    if (!targetSong) return;
    const wrapped = wrapTranspose(nextTranspose);
    if (setlist) {
      setError("");
      void updateSetlist(setlist.id, (latest) => {
        requireSameSetlistEntries(setlist, latest);
        const settings = occurrenceSettings(latest);
        settings[position] = entrySetting(targetSong, wrapped);
        return { songSettings: settings };
      })
        .then(setSetlist)
        .catch((err) =>
          setError(
            err instanceof EditConflict
              ? "The setlist changed elsewhere. Exit and reopen performance to change its transposition."
              : "Could not save transpose. Please try again.",
          ),
        );
    } else if (position === index) {
      setReadingTranspose(wrapped);
    }
  };
  const toggleTransposeBypass = () => {
    if (transpose !== 0) {
      setBypassedTranspose(transpose);
      saveOccurrenceTranspose(index, 0);
    } else if (bypassedTranspose !== null && bypassedTranspose !== 0) {
      const restore = bypassedTranspose;
      setBypassedTranspose(null);
      saveOccurrenceTranspose(index, restore);
    }
  };
  const reorderInSetlist = (from: number, to: number) => {
    if (!setlist || to < 0 || to >= order.length || from === to) return;
    setError("");
    void updateSetlist(setlist.id, (latest) => {
      requireSameSetlistEntries(setlist, latest);
      const nextIds = [...latest.songIds];
      const nextSettings = occurrenceSettings(latest);
      const [movedId] = nextIds.splice(from, 1);
      nextIds.splice(to, 0, movedId);
      const [movedSetting] = nextSettings.splice(from, 1);
      nextSettings.splice(to, 0, movedSetting);
      return { songIds: nextIds, songSettings: nextSettings };
    })
      .then((updated) => {
        setSetlist(updated);
        setOrder(updated.songIds);
        setSongs((prev) => {
          const copy = [...prev];
          const [movedSong] = copy.splice(from, 1);
          copy.splice(to, 0, movedSong);
          return copy;
        });
        // Keep focus on whichever song was currently playing.
        let nextIndex = index;
        if (index === from) nextIndex = to;
        else if (from < index && index <= to) nextIndex = index - 1;
        else if (to <= index && index < from) nextIndex = index + 1;
        if (nextIndex !== index) setIndex(nextIndex);
        if (params.has("occurrence"))
          setParams({ occurrence: String(nextIndex) }, { replace: true, state: navigationState });
        try {
          localStorage.setItem(
            sessionKey,
            JSON.stringify({ order: JSON.stringify(updated.songIds), index: nextIndex }),
          );
        } catch {
          /* Optional preference. */
        }
      })
      .catch((err) =>
        setError(
          err instanceof EditConflict
            ? "The setlist changed elsewhere. Exit and reopen performance to reorder songs."
            : "Could not reorder the setlist. Please try again.",
        ),
      );
  };
  const bpm = song?.tempo ?? metadata?.tempo;
  const meter = tempoMeter(song?.time ?? metadata?.time).label;
  const saveMeter = async (time: string) => {
    if (!song || savingMeter) return;
    setSavingMeter(true);
    try {
      // Apply the meter independently to the latest saved lyrics and the onstage snapshot.
      const changeMeter = (entry: Song) => ({ time, content: withSongTime(entry.content, time) });
      await updateSong(song.id, changeMeter);
      setSongs((previous) =>
        previous.map((entry) => (entry?.id === song.id ? { ...entry, ...changeMeter(entry) } : entry)),
      );
    } catch {
      setError("Could not save beat division. Please try again.");
    } finally {
      setSavingMeter(false);
    }
  };
  const exitUrl = listId
    ? navigationState?.exitToSong && song
      ? `/song/${song.id}?setlist=${listId}&occurrence=${index}`
      : `/setlist/${listId}`
    : `/song/${id}`;
  const fullscreenLabel = fullscreen ? "Exit fullscreen" : "Fullscreen";
  const showSetlistProgress = !!listId && order.length > 0;
  const bar = (
    <div className="performance-page__bar" role="toolbar" aria-label="Performance controls">
      <Link to={exitUrl}>← Exit</Link>
      <div className="performance-page__song-name">
        <h1 title={song?.title}>{song?.title ?? (loading ? "Loading…" : "Song unavailable")}</h1>
        {subtitle && (
          <span className="performance-page__subtitle" title={subtitle}>
            {subtitle}
          </span>
        )}
      </div>
      <div className="performance-page__status">
        {song &&
          (isValidTempo(bpm) ? (
            <TempoIndicator
              key={`${index}:${song.id}`}
              bpm={bpm}
              time={meter}
              runningValue={tempoRunning}
              onRunningChange={setTempoRunning}
            />
          ) : (
            <span className="performance-page__meter" title="Time signature">
              {meter}
            </span>
          ))}
        <div className="performance-page__caption">
          {song && (
            <>
              <span className="performance-page__key">{key === "Unknown key" ? key : `Key ${key}`}</span>
              {(transpose !== 0 || (bypassedTranspose !== null && bypassedTranspose !== 0)) && (
                <button
                  type="button"
                  className={`performance-page__transpose${transpose === 0 ? " performance-page__transpose--bypassed" : ""}`}
                  aria-pressed={transpose !== 0}
                  title={
                    transpose !== 0
                      ? `Transposition in semitones — click to bypass (${transpose > 0 ? `+${transpose}` : transpose} → 0)`
                      : `Bypassed T${(bypassedTranspose ?? 0) > 0 ? `+${bypassedTranspose}` : bypassedTranspose} — click to re-enable`
                  }
                  onClick={toggleTransposeBypass}
                >
                  {`T${(transpose !== 0 ? transpose : (bypassedTranspose ?? 0)) > 0 ? "+" : ""}${transpose !== 0 ? transpose : (bypassedTranspose ?? 0)}`}
                </button>
              )}
              {sourceCapo && (
                <span className="performance-page__capo-note" title="Capo setting from ChordPro source">
                  Capo {sourceCapo}
                </span>
              )}
            </>
          )}
        </div>
        <div className="performance-page__actions">
          {song && (
            <Link
              className="performance-page__edit"
              aria-label="Edit song"
              title="Quick edit song"
              state={navigationState}
              to={`/song/${song.id}?edit=true&from=performance${listId ? `&setlist=${listId}&occurrence=${index}` : ""}`}
            >
              <ActionIcon name="edit" />
            </Link>
          )}
          <button
            type="button"
            className="performance-page__controls-toggle"
            aria-label="Song controls"
            title="Toggle song controls"
            aria-pressed={controls}
            onClick={() => setControls((value) => !value)}
          >
            <ActionIcon name="display" />
          </button>
          {showSetlistProgress && (
            <button
              type="button"
              aria-label="Jump to song in setlist"
              title="Jump to song in setlist (J)"
              aria-expanded={jumperOpen}
              onClick={() => setJumperOpen(true)}
            >
              <ActionIcon name="list" />
            </button>
          )}
          <button
            className="performance-page__fullscreen"
            type="button"
            aria-label={fullscreenLabel}
            title={fullscreenLabel}
            onClick={() => void toggleFullscreen()}
          >
            <ActionIcon name={fullscreen ? "exitFullscreen" : "fullscreen"} />
          </button>
        </div>
      </div>
      {showSetlistProgress && (
        <div
          className="performance-page__progress"
          role="progressbar"
          aria-label="Setlist progress"
          aria-valuemin={0}
          aria-valuenow={index + 1}
          aria-valuemax={order.length}
          aria-valuetext={`Song ${index + 1} of ${order.length}`}
          title={`Song ${index + 1} of ${order.length}`}
          style={{ "--song-count": order.length } as CSSProperties}
        >
          {order.map((songId, position) => (
            <span
              // Segments track positions, including repeated occurrences of the same song.
              key={`${songId}:${position}`}
              data-current={position === index}
            />
          ))}
        </div>
      )}
    </div>
  );
  return (
    <div
      className="performance-page"
      ref={root}
      aria-describedby="performance-navigation-help"
      onTouchStart={(event) => {
        swipe.current = undefined;
        if (
          event.touches.length !== 1 ||
          (event.target instanceof HTMLElement &&
            event.target.closest("button, input, select, textarea, dialog, .song-view__controls"))
        )
          return;
        swipe.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      }}
      onTouchCancel={() => {
        swipe.current = undefined;
      }}
      onTouchEnd={(event) => {
        const start = swipe.current;
        swipe.current = undefined;
        if (!start || !event.changedTouches[0] || jumperOpen) return;
        const dx = event.changedTouches[0].clientX - start.x;
        const dy = event.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 2) move(dx < 0 ? 1 : -1);
      }}
    >
      <span className="sr-only" id="performance-navigation-help">
        Use Left or Up for the previous song, Right or Down for the next song, or swipe left/right.
      </span>
      {bar}
      {awake.enabled && awake.status.includes("Retry") && (
        <button
          type="button"
          className="performance-page__wake-retry"
          aria-label="Retry wake lock"
          onClick={awake.retry}
        >
          Screen wake lock paused ({awake.status}) — tap to retry
        </button>
      )}
      {showSetlistProgress && (
        <dialog
          ref={jumperDialog}
          closedby="any"
          className="performance-page__jumper"
          aria-label="Jump to song in setlist"
          onCancel={(event) => {
            event.preventDefault();
            setJumperOpen(false);
          }}
        >
          <div className="performance-page__options-heading">
            <div className="performance-page__jumper-heading">
              <strong>{setlist?.name ?? "Setlist"}</strong>
              {order.length > 0 && (
                <span className="performance-page__jumper-hint">
                  {jumpDigits ? `Jumping to #${jumpDigits}…` : `1–${order.length}, ↑↓ + Enter`}
                </span>
              )}
            </div>
            <button type="button" aria-label="Close setlist jumper" onClick={() => setJumperOpen(false)}>
              ×
            </button>
          </div>
          {song && (
            <div className="performance-page__jumper-current">
              <span>
                Now playing: <strong>{song.title}</strong> ({key})
              </span>
              <div className="performance-page__jumper-controls">
                <button
                  type="button"
                  aria-label="Transpose current song down"
                  onClick={() => saveOccurrenceTranspose(index, transpose - 1)}
                >
                  -1
                </button>
                <button
                  type="button"
                  className="performance-page__jumper-tbtn"
                  title="Toggle transpose bypass"
                  onClick={toggleTransposeBypass}
                >
                  {transpose > 0 ? `+${transpose}` : transpose}
                </button>
                <button
                  type="button"
                  aria-label="Transpose current song up"
                  onClick={() => saveOccurrenceTranspose(index, transpose + 1)}
                >
                  +1
                </button>
              </div>
            </div>
          )}
          <ol className="performance-page__jumper-list">
            {order.map((songId, position) => {
              const entry = songs[position];
              const details = entry
                ? songSettingDetails(entry, setlist?.songSettings?.[position], chordMode)
                : undefined;
              return (
                <li key={`${songId}:${position}`} className="performance-page__jumper-row">
                  <button
                    type="button"
                    className="performance-page__jumper-select"
                    aria-current={position === index ? "true" : undefined}
                    data-focused={position === jumperFocus ? "true" : undefined}
                    onMouseEnter={() => setJumperFocus(position)}
                    onClick={() => {
                      jumpTo(position);
                      setJumperOpen(false);
                    }}
                  >
                    <span className="performance-page__jumper-num">{position + 1}</span>
                    <span className="performance-page__jumper-title">{entry?.title ?? "Missing song"}</span>
                    {details && details.key !== "Unknown key" && (
                      <span className="performance-page__jumper-key">{details.key}</span>
                    )}
                    {details && details.transpose !== 0 && (
                      <span className="performance-page__jumper-transpose">
                        T{details.transpose > 0 ? "+" : ""}
                        {details.transpose}
                      </span>
                    )}
                  </button>
                  <div className="performance-page__jumper-edit">
                    <button
                      type="button"
                      disabled={!entry}
                      aria-label={`Transpose ${entry?.title ?? `song ${position + 1}`} down`}
                      title="Transpose -1"
                      onClick={() => details && saveOccurrenceTranspose(position, details.transpose - 1)}
                    >
                      -1
                    </button>
                    <button
                      type="button"
                      disabled={!entry}
                      aria-label={`Transpose ${entry?.title ?? `song ${position + 1}`} up`}
                      title="Transpose +1"
                      onClick={() => details && saveOccurrenceTranspose(position, details.transpose + 1)}
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      disabled={position === 0}
                      aria-label={`Move ${entry?.title ?? `song ${position + 1}`} up`}
                      title="Move up"
                      onClick={() => reorderInSetlist(position, position - 1)}
                    >
                      <ActionIcon name="arrowUp" />
                    </button>
                    <button
                      type="button"
                      disabled={position === order.length - 1}
                      aria-label={`Move ${entry?.title ?? `song ${position + 1}`} down`}
                      title="Move down"
                      onClick={() => reorderInSetlist(position, position + 1)}
                    >
                      <ActionIcon name="arrowDown" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </dialog>
      )}
      {error && <p role="alert">{error}</p>}
      {song ? (
        <SongView
          key={`${sessionKey}:${index}:${song.id}:${mode}`}
          viewRef={songViewRef}
          content={song.content}
          transposeValue={transpose}
          onTransposeChange={(next) => saveOccurrenceTranspose(index, next)}
          fitToScreen={mode === "auto"}
          readingKey={`${sessionKey}:${index}:${song.id}`}
          paginated={mode === "pages"}
          hideControls={!controls}
          extraControls={
            <fieldset className="song-view__control-group" aria-label="Meter">
              <span className="song-view__control-label">Meter</span>
              <select
                aria-label="Beat division"
                className="song-view__select"
                value={meter}
                disabled={!song || savingMeter}
                onChange={(event) => void saveMeter(event.target.value)}
              >
                {[...new Set([meter, "4/4", "3/4", "2/4", "2/3", "6/8", "8/8", "5/4", "7/8"])].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </fieldset>
          }
        />
      ) : (
        <p className="performance-page__empty">
          {loading
            ? "Loading your songs…"
            : songs.length
              ? "This song is missing from your library. Use arrow keys or swipe to continue."
              : "This setlist has no songs yet."}
        </p>
      )}
      {showSetlistProgress && (
        <button
          type="button"
          className="performance-page__position"
          aria-label={`Setlist position ${index + 1} of ${order.length} — open setlist jumper`}
          title="Jump to any song in this setlist (J)"
          onClick={() => setJumperOpen(true)}
        >
          {index + 1}/{order.length}
        </button>
      )}
    </div>
  );
};
