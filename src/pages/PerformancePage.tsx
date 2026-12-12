import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { ActionIcon } from "../components/ActionIcon";
import type { LibraryWorkspaceContext } from "../components/LibraryWorkspace";
import { SongView } from "../components/SongView";
import { TempoIndicator } from "../components/TempoIndicator";
import { getSetlist, getSongs, type Setlist, type Song, updateSetlist, updateSong } from "../db";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import { useWakeLock } from "../hooks/useWakeLock";
import { blockPwaUpdate } from "../pwa/lifecycle";
import { extractMetadata } from "../utils/chordEngine";
import { EditConflict } from "../utils/editConflict";
import {
  entrySetting,
  occurrenceSettings,
  requireSameSetlistEntries,
  songSettingDetails,
} from "../utils/setlistSettings";
import { isValidTempo, tempoMeter, withSongTime } from "../utils/tempo";
import "./PerformancePage.scss";

type Mode = "auto" | "scroll" | "pages";
export const PerformancePage = () => {
  const { id, listId } = useParams();
  const { openLibrarySearch } = useOutletContext<LibraryWorkspaceContext>();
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
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const saved = localStorage.getItem("performance_mode");
      return saved === "scroll" || saved === "pages" ? saved : "auto";
    } catch {
      return "auto";
    }
  });
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsDialog = useRef<HTMLDialogElement>(null);
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined);
  const [savingMeter, setSavingMeter] = useState(false);
  const [controls, setControls] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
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
  const move = useCallback(
    (delta: number) => {
      const next = Math.max(0, Math.min(songs.length - 1, index + delta));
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
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        optionsOpen ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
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
  }, [move, optionsOpen]);
  useEffect(() => {
    if (optionsOpen) optionsDialog.current?.showModal();
    else optionsDialog.current?.close();
  }, [optionsOpen]);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: Song identity resets the temporary reading transpose.
  useEffect(() => {
    setReadingTranspose(song?.defaultTranspose ?? 0);
  }, [song?.id, song?.defaultTranspose]);
  const metadata = song ? extractMetadata(song.content) : undefined;
  const subtitle = song?.subtitle?.trim() || metadata?.subtitle;
  const [{ chordMode }] = useReadingPreferences();
  const { key, transpose } = songSettingDetails(
    song,
    setlist ? setlist.songSettings?.[index] : { transpose: readingTranspose },
    chordMode,
  );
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
        <div className="performance-page__caption">
          {song && (
            <>
              <span className="performance-page__key">{key === "Unknown key" ? key : `Key ${key}`}</span>
              {transpose !== 0 && (
                <span className="performance-page__transpose" title="Transposition in semitones">
                  T{transpose > 0 ? "+" : ""}
                  {transpose}
                </span>
              )}
            </>
          )}
        </div>
        <div className="performance-page__actions">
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
            className="performance-page__fullscreen"
            type="button"
            aria-label={fullscreenLabel}
            title={fullscreenLabel}
            onClick={() => void toggleFullscreen()}
          >
            <ActionIcon name={fullscreen ? "exitFullscreen" : "fullscreen"} />
          </button>
          <button
            type="button"
            aria-label="Performance options"
            title="Performance options"
            onClick={() => setOptionsOpen(true)}
          >
            <ActionIcon name="settings" />
          </button>
          {!fullscreen && (
            <button
              className="performance-page__search"
              type="button"
              aria-label="Search songs & setlists"
              aria-haspopup="dialog"
              aria-controls="library-search"
              title="Search songs & setlists"
              onClick={openLibrarySearch}
            >
              <ActionIcon name="search" />
            </button>
          )}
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
        if (!start || !event.changedTouches[0] || optionsOpen) return;
        const dx = event.changedTouches[0].clientX - start.x;
        const dy = event.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 2) move(dx < 0 ? 1 : -1);
      }}
    >
      <span className="sr-only" id="performance-navigation-help">
        Use Left or Up for the previous song, Right or Down for the next song, or swipe left/right.
      </span>
      {bar}
      <dialog
        ref={optionsDialog}
        className="performance-page__options"
        aria-label="Performance options"
        onCancel={(event) => {
          event.preventDefault();
          setOptionsOpen(false);
        }}
      >
        <div className="performance-page__options-heading">
          <strong>Performance options</strong>
          <button type="button" aria-label="Close performance options" onClick={() => setOptionsOpen(false)}>
            ×
          </button>
        </div>
        <button
          className="performance-page__mobile-fullscreen"
          type="button"
          onClick={() => {
            setOptionsOpen(false);
            void toggleFullscreen();
          }}
        >
          {fullscreenLabel}
        </button>
        <button type="button" aria-pressed={awake.enabled} onClick={awake.toggle}>
          Keep screen awake
        </button>
        {awake.enabled && <span className="performance-page__wake-status">Screen: {awake.status}</span>}
        {awake.enabled && awake.status.includes("Retry") && (
          <button type="button" onClick={awake.retry}>
            Retry wake lock
          </button>
        )}
        <label>
          Reading{" "}
          <select
            aria-label="Reading mode"
            value={mode}
            onChange={(event) => {
              const value = event.target.value as Mode;
              setMode(value);
              try {
                localStorage.setItem("performance_mode", value);
              } catch {
                /* Reading mode still applies for this session. */
              }
              setOptionsOpen(false);
            }}
          >
            <option value="auto">Fit screen</option>
            <option value="scroll">Scroll</option>
            <option value="pages">Pages</option>
          </select>
        </label>
        <label>
          Beat division
          <select
            aria-label="Beat division"
            value={meter}
            disabled={!song || savingMeter}
            onChange={(event) => void saveMeter(event.target.value)}
          >
            {[...new Set([meter, "4/4", "3/4", "2/4", "2/3", "6/8", "8/8", "5/4", "7/8"])].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <small>
          Saved for this song. Defaults to 4/4. Quarter-note BPM; eighth-note divisions pulse twice per quarter note.
        </small>
        <button
          type="button"
          aria-pressed={controls}
          onClick={() => {
            setControls((value) => !value);
            setOptionsOpen(false);
          }}
        >
          Song controls
        </button>
      </dialog>
      {error && <p role="alert">{error}</p>}
      {song ? (
        <SongView
          key={`${sessionKey}:${index}:${song.id}:${mode}`}
          content={song.content}
          transposeValue={transpose}
          onTransposeChange={
            setlist
              ? (transpose) => {
                  setError("");
                  void updateSetlist(setlist.id, (latest) => {
                    requireSameSetlistEntries(setlist, latest);
                    const settings = occurrenceSettings(latest);
                    settings[index] = entrySetting(song, transpose);
                    return { songSettings: settings };
                  })
                    .then(setSetlist)
                    .catch((error) =>
                      setError(
                        error instanceof EditConflict
                          ? "The setlist changed elsewhere. Exit and reopen performance to change its transposition."
                          : "Could not save transpose. Please try again.",
                      ),
                    );
                }
              : setReadingTranspose
          }
          fitToScreen={mode === "auto"}
          readingKey={`${sessionKey}:${index}:${song.id}`}
          paginated={mode === "pages"}
          hideControls={!controls}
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
        <span className="performance-page__position" aria-hidden="true">
          {index + 1}/{order.length}
        </span>
      )}
    </div>
  );
};
