import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { ActionIcon } from "../components/ActionIcon";
import type { LibraryWorkspaceContext } from "../components/LibraryWorkspace";
import { SongActions } from "../components/SongActions";
import { SongView } from "../components/SongView";
import { TempoIndicator } from "../components/TempoIndicator";
import {
  addSetlist,
  addSong,
  deleteSong,
  getSetlist,
  getSong,
  restoreSong,
  type Song,
  updateSetlist,
  updateSongAndEntries,
} from "../db";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import { useSetlistOccurrence } from "../hooks/useSetlistOccurrence";
import { useUnsavedEdits } from "../hooks/useUnsavedEdits";
import { localCalendarDate } from "../utils/calendarDate";
import {
  chordProToSimple,
  extractMetadata,
  injectMetadata,
  parseChordPro,
  type SongMetadata,
  simpleEditorChanges,
  simpleToChordPro,
  stripMetadata,
} from "../utils/chordEngine";
import { confirmAction, discardChangesRequest } from "../utils/confirm";
import { EditConflict, requireUnchanged } from "../utils/editConflict";
import { keyChoices, shiftedKeyName, transposeChordProText } from "../utils/keyChange";
import { tagSearchQuery } from "../utils/librarySearch";
import { recordFingerprint } from "../utils/recordFingerprint";
import {
  defaultSongSetting,
  effectiveTranspose,
  occurrenceSettings,
  rebaseSetting,
  requireSameSetlistEntries,
  songKey,
  songSettingDetails,
  wrapTranspose,
} from "../utils/setlistSettings";
import { isValidTempo, MAX_BPM, MIN_BPM } from "../utils/tempo";
import { showToast } from "../utils/toast";
import "./SongPage.scss";

type EditorMode = "simple" | "advanced";
const extendedMetadataFields = ["composer", "lyricist", "copyright", "album", "year", "duration"] as const;

function extractEditorMetadata(song: Partial<Song>): SongMetadata {
  const metadata = extractMetadata(song.content ?? "");
  return {
    ...metadata,
    ...Object.fromEntries(extendedMetadataFields.map((key) => [key, metadata[key] ?? song[key]])),
  };
}

const listPhrase = (items: string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? "");

export const SongPage = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { state: navigationState } = useLocation();
  const { currentSetlistId, currentSetlist, songSetCounts, selectCurrentSetlist } =
    useOutletContext<LibraryWorkspaceContext>();
  const [addingToSet, setAddingToSet] = useState(false);
  const [setMessage, setSetMessage] = useState("");
  const addingRef = useRef(false);
  const addToSet = async () => {
    if (!id || isNew || addingRef.current) return;
    addingRef.current = true;
    setAddingToSet(true);
    setSetMessage("");
    try {
      const savedSong = await getSong(id);
      if (!savedSong) throw new Error("Song no longer exists");
      const current = currentSetlistId ? await getSetlist(currentSetlistId) : undefined;
      if (current) {
        await updateSetlist(current.id, (latest) => ({
          songIds: [...latest.songIds, id],
          songSettings: [...occurrenceSettings(latest), defaultSongSetting(savedSong)],
        }));
        setSetMessage(`Added to ${current.name}`);
      } else {
        const date = localCalendarDate();
        const listId = await addSetlist({
          name: date,
          date,
          songIds: [id],
          songSettings: [defaultSongSetting(savedSong)],
        });
        selectCurrentSetlist(listId);
        setSetMessage(`Created ${date} and added song`);
      }
    } catch {
      setSetMessage("Could not add the song to a setlist. Please try again.");
    } finally {
      addingRef.current = false;
      setAddingToSet(false);
    }
  };
  const [searchParams] = useSearchParams();
  const occurrenceIndex = Number(searchParams.get("occurrence") ?? 0);
  const occurrence = useSetlistOccurrence(searchParams.get("setlist"), id, occurrenceIndex);
  const isNew = id === "new";
  const startInEditMode = isNew || searchParams.get("edit") === "true";

  const [song, setSong] = useState<Partial<Song>>({
    title: "",
    artist: "",
    content: "",
    key: "",
    tempo: undefined,
    time: "",
    tags: [],
  });
  const [isEditing, setIsEditing] = useState(startInEditMode);
  const [editorMode, setEditorMode] = useState<EditorMode>("simple");
  const [simpleContent, setSimpleContent] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const songBaseline = useRef<string | undefined>(undefined);
  const checkSongBaseline = (latest: Song | undefined) =>
    requireUnchanged(
      songBaseline.current,
      recordFingerprint(latest),
      "This song changed elsewhere. Your draft is still here. Copy your edits before canceling to load the saved version.",
    );
  const [dirty, setDirty] = useState(false);
  const allowLeave = useUnsavedEdits(isEditing && dirty);
  const [readingTranspose, setReadingTranspose] = useState(0);
  // Semitones the chords moved through "Change key" since the song was loaded or saved.
  const [keyShift, setKeyShift] = useState(0);
  const [keyMessage, setKeyMessage] = useState("");
  const [headerControls, setHeaderControls] = useState<HTMLDivElement | null>(null);
  const [{ chordMode }] = useReadingPreferences();
  const readingDetails = songSettingDetails(
    song as Song,
    occurrence.list ? occurrence.setting : { transpose: readingTranspose },
    chordMode,
  );
  const setCount = songSetCounts.get(id ?? "") ?? 0;
  const hasTempo = isValidTempo(readingDetails.bpm);
  const songCapo = useMemo(() => {
    const capo = song?.content ? extractMetadata(song.content).capo : undefined;
    return capo && capo > 0 ? capo : undefined;
  }, [song]);
  const performanceReturn =
    searchParams.get("from") === "performance"
      ? occurrence.list
        ? `/perform/setlist/${occurrence.list.id}?occurrence=${occurrenceIndex}`
        : `/perform/song/${id}`
      : undefined;
  const removeFromSet = async () => {
    if (!id || !currentSetlistId || addingRef.current) return;
    addingRef.current = true;
    setAddingToSet(true);
    try {
      const current = occurrence.list?.id === currentSetlistId ? occurrence.list : currentSetlist;
      if (!current) throw new Error("Setlist no longer exists");
      const index =
        occurrence.list?.id === current.id && current.songIds[occurrenceIndex] === id
          ? occurrenceIndex
          : current.songIds.indexOf(id);
      if (index < 0) return;
      await updateSetlist(current.id, (latest) => {
        requireSameSetlistEntries(current, latest);
        return {
          songIds: latest.songIds.filter((_, i) => i !== index),
          songSettings: occurrenceSettings(latest).filter((_, i) => i !== index),
        };
      });
      setSetMessage(`Removed one occurrence from ${current.name}`);
      if (occurrence.list?.id === current.id) {
        const params = new URLSearchParams(searchParams);
        if (index === occurrenceIndex) {
          params.delete("setlist");
          params.delete("occurrence");
        } else if (index < occurrenceIndex) params.set("occurrence", String(occurrenceIndex - 1));
        navigate(`/song/${id}?${params}`, { replace: true });
      }
    } catch (error) {
      setSetMessage(error instanceof EditConflict ? error.message : "Could not remove the song. Please try again.");
    } finally {
      addingRef.current = false;
      setAddingToSet(false);
    }
  };

  // Resizable split pane state
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [isResizing, setIsResizing] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);

  // The simple text generated from the song. While it is unchanged, the ChordPro
  // content is kept as is instead of being rebuilt from the simple text.
  const simpleBaseline = useRef("");
  const loadSimple = useCallback((content: string) => {
    let simple: string;
    try {
      simple = chordProToSimple(stripMetadata(content));
    } catch {
      // If conversion fails, just strip metadata and use as-is
      simple = stripMetadata(content);
    }
    simpleBaseline.current = simple;
    setSimpleContent(simple);
  }, []);

  // Convert ChordPro to simple format (with metadata stripped) when entering edit mode
  useEffect(() => {
    if (isEditing && song.content) loadSimple(song.content);
  }, [isEditing, song.content, loadSimple]);

  // What saving from the simple editor would change; songs it cannot keep intact open in Advanced.
  const simpleChanges = useMemo(
    () => (isEditing ? simpleEditorChanges(song.content ?? "") : []),
    [isEditing, song.content],
  );
  const editorModeChosenFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!isEditing) {
      editorModeChosenFor.current = undefined;
      return;
    }
    const songKey = song.id ?? "new";
    if (loading || editorModeChosenFor.current === songKey) return;
    editorModeChosenFor.current = songKey;
    setEditorMode(simpleEditorChanges(song.content ?? "").length ? "advanced" : "simple");
  }, [isEditing, loading, song.id, song.content]);

  const loadSong = useCallback(
    async (songId: string) => {
      try {
        const loadedSong = await getSong(songId);
        if (loadedSong) {
          songBaseline.current = recordFingerprint(loadedSong);
          setSong({
            ...loadedSong,
            subtitle: loadedSong.subtitle ?? extractMetadata(loadedSong.content).subtitle,
          });
          setReadingTranspose(loadedSong.defaultTranspose ?? 0);
          setTagInput("");
          setSaveError("");
          setKeyShift(0);
          setKeyMessage("");
          setDirty(false);
        } else {
          navigate("/");
        }
      } catch (error) {
        console.error("Failed to load song:", error);
        navigate("/");
      } finally {
        setLoading(false);
      }
    },
    [navigate],
  );

  const openedSongId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (openedSongId.current === id) return;
    openedSongId.current = id;
    songBaseline.current = undefined;
    setIsEditing(startInEditMode);
    setSetMessage("");
    setSaveError("");
    setDirty(false);
    if (isNew) {
      setSong({ title: "", artist: "", content: "", key: "", tags: [] });
      setSimpleContent("");
      setTagInput("");
      setLoading(false);
    } else if (id) {
      setLoading(true);
      void loadSong(id);
    }
  }, [id, isNew, startInEditMode, loadSong]);

  // Parse the simple content to show a live preview
  const previewHtml = useMemo(() => {
    if (!simpleContent) return "";
    try {
      // Convert simple to ChordPro, then parse for HTML
      const chordPro = simpleToChordPro(simpleContent);
      const parsed = parseChordPro(chordPro);
      return parsed.html;
    } catch {
      return '<p style="color: #ef4444;">Preview unavailable</p>';
    }
  }, [simpleContent]);

  // Handle split pane resizing
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const container = splitContainerRef.current;
      const rect = container.getBoundingClientRect();
      const newRatio = (e.clientX - rect.left) / rect.width;
      setSplitRatio(Math.max(0.2, Math.min(0.8, newRatio)));
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing]);

  const handleSave = async () => {
    if (saving) return;
    setSaveError("");
    // Build the final ChordPro content with metadata
    let lyricsContent = "";

    if (editorMode === "simple" && simpleContent !== simpleBaseline.current) {
      try {
        lyricsContent = simpleToChordPro(simpleContent);
      } catch {
        lyricsContent = simpleContent;
      }
    } else {
      // Advanced mode or untouched simple text: strip existing metadata first (we'll re-inject from form)
      lyricsContent = stripMetadata(song.content || "");
    }

    // Extract existing metadata from original content to preserve extended fields
    // (composer, lyricist, copyright, album, year, duration, subtitle)
    const existingMetadata = extractEditorMetadata(song);

    // Build metadata from form fields, merged with existing extended metadata
    const metadata: SongMetadata = {
      // Primary fields from form
      title: song.title?.trim() || undefined,
      artist: song.artist || undefined,
      key: song.key || undefined,
      tempo: song.tempo || undefined,
      time: song.time || undefined,
      // Preserve extended metadata from original content, including legacy {capo} directives
      capo: existingMetadata.capo,
      subtitle: song.subtitle || undefined,
      composer: existingMetadata.composer,
      lyricist: existingMetadata.lyricist,
      copyright: existingMetadata.copyright,
      album: existingMetadata.album,
      year: existingMetadata.year,
      duration: existingMetadata.duration,
    };

    // Inject metadata into the content
    const contentToSave = injectMetadata(lyricsContent, metadata);

    if (!song.title?.trim() || !lyricsContent.trim()) {
      setSaveError("Please enter a title and content.");
      return;
    }

    if (!Number.isInteger(song.defaultTranspose ?? 0) || Math.abs(song.defaultTranspose ?? 0) > 24) {
      setSaveError("Standard transposition must be a whole number between -24 and 24.");
      return;
    }
    if (song.tempo !== undefined && (!Number.isInteger(song.tempo) || !isValidTempo(song.tempo))) {
      setSaveError(`Tempo must be a whole number between ${MIN_BPM} and ${MAX_BPM} BPM.`);
      return;
    }
    setSaving(true);
    try {
      const songData = {
        title: song.title.trim(),
        artist: song.artist || "Unknown",
        content: contentToSave,
        key: song.key,
        defaultTranspose: song.defaultTranspose ?? 0,
        tempo: song.tempo,
        time: song.time,
        // Preserve extended metadata in database too
        subtitle: song.subtitle || undefined,
        composer: existingMetadata.composer,
        lyricist: existingMetadata.lyricist,
        copyright: existingMetadata.copyright,
        album: existingMetadata.album,
        year: existingMetadata.year,
        duration: existingMetadata.duration,
        tags: [...new Set([...(song.tags ?? []), tagInput.trim()].filter(Boolean))],
      };

      if (isNew) {
        const newId = await addSong(songData);
        allowLeave();
        setDirty(false);
        navigate(`/song/${newId}`, { replace: true });
      } else if (id) {
        // Setlist entries keep sounding the same: chords moved by keyShift, and a key label
        // corrected by hand must not shift entries that remember the old key.
        const updated = await updateSongAndEntries(
          id,
          (latest) => {
            checkSongBaseline(latest);
            return songData;
          },
          (setting, before, after) => rebaseSetting(setting, songKey(before), songKey(after), keyShift),
        );
        songBaseline.current = recordFingerprint(updated);
        setSong(updated);
      }
      setKeyShift(0);
      setKeyMessage("");
      setTagInput("");
      setIsEditing(false);
      setDirty(false);
      setReadingTranspose(song.defaultTranspose ?? 0);
      if (performanceReturn) {
        allowLeave();
        navigate(performanceReturn, { state: navigationState });
      }
    } catch (error) {
      if (!(error instanceof EditConflict)) console.error("Failed to save song:", error);
      setSaveError(
        error instanceof EditConflict
          ? error.message
          : "Could not save the song. Your edits are still here; please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  // Delete right away and offer Undo, which also restores the song's setlist entries.
  const removeSong = async () => {
    if (!id) return;
    try {
      const deleted = await deleteSong(id, checkSongBaseline);
      allowLeave();
      setDirty(false);
      navigate("/");
      if (deleted)
        showToast({
          message: `Deleted “${deleted.song.title}”.`,
          actionLabel: "Undo",
          action: async () => {
            await restoreSong(deleted);
            navigate(`/song/${deleted.song.id}`);
          },
        });
    } catch (error) {
      setSaveError(error instanceof EditConflict ? error.message : "Could not delete the song. Please try again.");
    }
  };

  const handleAddTag = () => {
    if (tagInput.trim() && !song.tags?.includes(tagInput.trim())) {
      setDirty(true);
      setSong((prev) => ({
        ...prev,
        tags: [...(prev.tags || []), tagInput.trim()],
      }));
    }
    setTagInput("");
  };

  const handleRemoveTag = (tag: string) => {
    setDirty(true);
    setSong((prev) => ({
      ...prev,
      tags: (prev.tags || []).filter((t) => t !== tag),
    }));
  };

  // The Key field is what saving writes, so the editor changes keys from it.
  const currentKey = song.key?.trim() || undefined;
  /** Rewrite the chords (and key) by `delta` semitones, keeping unsaved simple-editor edits. */
  const changeKey = (delta: number) => {
    const targetKey = shiftedKeyName(currentKey, delta);
    if (!delta || !targetKey) return;
    let content = song.content ?? "";
    if (editorMode === "simple" && simpleContent !== simpleBaseline.current) {
      try {
        content = injectMetadata(simpleToChordPro(simpleContent), {
          ...extractEditorMetadata(song),
          subtitle: song.subtitle || undefined,
          title: song.title || undefined,
          artist: song.artist || undefined,
          key: currentKey,
          tempo: song.tempo || undefined,
          time: song.time || undefined,
        });
      } catch {
        setSaveError("Fix the song text before changing its key.");
        return;
      }
    }
    const shift = wrapTranspose(keyShift + delta);
    setSong((prev) => ({
      ...prev,
      content: transposeChordProText(content, delta, targetKey),
      key: targetKey,
      // The standard transposition keeps starting new setlist entries in the same sounding key.
      defaultTranspose: wrapTranspose((prev.defaultTranspose ?? 0) - delta),
    }));
    setKeyShift(shift);
    setKeyMessage(
      shift
        ? `Chords moved ${shift > 0 ? "up" : "down"} ${Math.abs(shift)} ${Math.abs(shift) === 1 ? "semitone" : "semitones"} to ${targetKey}. Setlists and the standard transposition keep their sound.`
        : `Chords are back in ${targetKey}.`,
    );
    setDirty(true);
  };

  const switchEditorMode = (mode: EditorMode) => {
    if (mode === "advanced" && editorMode === "simple" && simpleContent !== simpleBaseline.current) {
      // Convert edited simple text to ChordPro before switching
      try {
        const chordPro = simpleToChordPro(simpleContent);
        // Preserve extended metadata while updating the editable fields.
        const metadata: SongMetadata = {
          ...extractEditorMetadata(song),
          subtitle: song.subtitle || undefined,
          title: song.title || undefined,
          artist: song.artist || undefined,
          key: song.key || undefined,
          tempo: song.tempo || undefined,
          time: song.time || undefined,
        };
        setSong((prev) => ({ ...prev, content: injectMetadata(chordPro, metadata) }));
      } catch {
        // Keep existing content
      }
    } else if (mode === "simple" && editorMode === "advanced") {
      // Convert ChordPro to simple before switching (strip metadata)
      loadSimple(song.content || "");
    }
    setEditorMode(mode);
  };

  if (loading) {
    return (
      <div className="song-page song-page--loading">
        <div className="song-page__spinner" />
        <p>Loading song…</p>
      </div>
    );
  }

  return (
    <div className="song-page">
      <header className="song-page__header">
        {!isEditing && (
          <div className="song-page__title-row">
            <h1 className="song-page__title song-page__title--reading">{song.title || "Untitled"}</h1>
            {song.artist && <span className="song-page__artist">by {song.artist}</span>}
            {occurrence.list && (
              <nav className="song-page__set-nav" aria-label="Setlist song navigation">
                <Link
                  to={
                    occurrenceIndex > 0
                      ? `/song/${occurrence.list.songIds[occurrenceIndex - 1]}?setlist=${occurrence.list.id}&occurrence=${occurrenceIndex - 1}`
                      : "#"
                  }
                  className="song-page__set-step"
                  aria-disabled={occurrenceIndex <= 0}
                  tabIndex={occurrenceIndex <= 0 ? -1 : undefined}
                  aria-label="Previous song in setlist"
                  title="Previous song in setlist"
                  onClick={(e) => {
                    if (occurrenceIndex <= 0) e.preventDefault();
                  }}
                >
                  <ActionIcon name="chevronLeft" />
                </Link>
                <Link
                  to={`/setlist/${occurrence.list.id}?song=${occurrenceIndex}`}
                  className="song-page__set-pos"
                  title={`Open setlist: ${occurrence.list.name}`}
                >
                  {occurrenceIndex + 1}/{occurrence.list.songIds.length}
                </Link>
                <Link
                  to={
                    occurrenceIndex < occurrence.list.songIds.length - 1
                      ? `/song/${occurrence.list.songIds[occurrenceIndex + 1]}?setlist=${occurrence.list.id}&occurrence=${occurrenceIndex + 1}`
                      : "#"
                  }
                  className="song-page__set-step"
                  aria-disabled={occurrenceIndex >= occurrence.list.songIds.length - 1}
                  tabIndex={occurrenceIndex >= occurrence.list.songIds.length - 1 ? -1 : undefined}
                  aria-label="Next song in setlist"
                  title="Next song in setlist"
                  onClick={(e) => {
                    if (occurrenceIndex >= (occurrence.list?.songIds.length ?? 0) - 1) e.preventDefault();
                  }}
                >
                  <ActionIcon name="chevronRight" />
                </Link>
              </nav>
            )}
            <Link className="song-page__set-count" to={`/setlists?q=${encodeURIComponent(id ?? "")}`}>
              In {setCount} {setCount === 1 ? "setlist" : "setlists"}
            </Link>
            <span className="song-page__meta-tag song-page__key" title="Key">
              {readingDetails.key}
            </span>
            {songCapo && (
              <span className="song-page__meta-tag song-page__capo-note" title="Capo setting from ChordPro source">
                Capo {songCapo}
              </span>
            )}
            {hasTempo ? (
              <TempoIndicator bpm={readingDetails.bpm} time={readingDetails.time} badge />
            ) : (
              readingDetails.time && (
                <span className="song-page__meta-tag" title="Time signature">
                  {readingDetails.time}
                </span>
              )
            )}
            {song.tags && song.tags.length > 0 && (
              <div className="song-page__tags-inline">
                {song.tags.map((tag) => (
                  <Link
                    key={tag}
                    className="song-page__tag-inline"
                    to={`/?q=${encodeURIComponent(tagSearchQuery(tag))}`}
                    title={`Find songs tagged ${tag}`}
                  >
                    {tag}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}

        {isEditing && (
          <div className="song-page__title-row">
            <h1 className="song-page__title">{isNew ? "New Song" : "Edit Song"}</h1>
          </div>
        )}

        {occurrence.error && <p role="alert">{occurrence.error}</p>}
        {saveError && <p role="alert">{saveError}</p>}
        {setMessage && <output className="song-page__set-message">{setMessage}</output>}
        <div className="song-page__actions">
          {!isEditing && (
            <>
              <div className="song-page__reading-actions" ref={setHeaderControls} />
              <SongActions
                actions={(close) => (
                  <>
                    <button
                      type="button"
                      className="song-page__btn song-page__btn--secondary song-page__btn--icon song-page__secondary-action"
                      disabled={addingToSet}
                      onClick={() => {
                        close();
                        void addToSet();
                      }}
                      aria-label="Add to setlist"
                      title="Add this song to the current setlist, or create one dated today"
                    >
                      <ActionIcon name="setlistAdd" />
                      <span>Add to setlist</span>
                    </button>
                    {currentSetlist?.songIds.includes(id ?? "") && (
                      <button
                        type="button"
                        className="song-page__btn song-page__btn--secondary song-page__btn--icon song-page__secondary-action"
                        disabled={addingToSet}
                        onClick={() => {
                          close();
                          void removeFromSet();
                        }}
                        aria-label="Remove from setlist"
                        title="Remove one occurrence from the current setlist"
                      >
                        <ActionIcon name="setlistRemove" />
                        <span>Remove from setlist</span>
                      </button>
                    )}
                    <Link
                      to={`/print/song/${id}?transpose=${readingDetails.transpose}${occurrence.list ? `&setlist=${occurrence.list.id}&occurrence=${occurrenceIndex}` : ""}`}
                      className="song-page__btn song-page__btn--secondary song-page__btn--icon song-page__secondary-action"
                      onClick={close}
                      aria-label="Print"
                      title="Print this song or save it as PDF, in the key shown"
                    >
                      <ActionIcon name="print" />
                      <span>Print</span>
                    </Link>
                  </>
                )}
              />
            </>
          )}
          {isEditing ? (
            <>
              {!isNew && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void removeSong()}
                  className="song-page__btn song-page__btn--danger song-page__delete"
                >
                  <ActionIcon name="delete" />
                  Delete song
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (dirty && !(await confirmAction(discardChangesRequest))) return;
                  allowLeave();
                  setDirty(false);
                  if (performanceReturn) navigate(performanceReturn, { state: navigationState });
                  else if (isNew) navigate("/");
                  else if (id) {
                    await loadSong(id);
                    setIsEditing(false);
                  }
                }}
                className="song-page__btn song-page__btn--secondary"
              >
                <ActionIcon name="cancel" />
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="song-page__btn song-page__btn--primary"
              >
                <ActionIcon name="save" />
                {saving ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="song-page__btn song-page__btn--secondary"
            >
              <ActionIcon name="edit" />
              Edit
            </button>
          )}
          {!isEditing && (
            <Link
              to={
                occurrence.list
                  ? `/perform/setlist/${occurrence.list.id}?occurrence=${occurrenceIndex}`
                  : `/perform/song/${id}`
              }
              className="song-page__btn song-page__btn--secondary"
              state={{ exitToSong: true }}
            >
              <ActionIcon name="perform" />
              Perform
            </Link>
          )}
        </div>
      </header>

      {isEditing ? (
        <div className="song-page__editor" onInput={() => setDirty(true)}>
          {/* Row 1: Title, Artist, Key */}
          <div className="song-page__meta-row">
            <div className="song-page__field song-page__field--flex2">
              <label htmlFor="song-title">Title</label>
              <input
                id="song-title"
                type="text"
                value={song.title || ""}
                onChange={(e) => setSong((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="Song title"
              />
            </div>
            <div className="song-page__field song-page__field--flex2">
              <label htmlFor="song-subtitle">Alternative title</label>
              <input
                id="song-subtitle"
                value={song.subtitle || ""}
                onChange={(e) => setSong((prev) => ({ ...prev, subtitle: e.target.value }))}
                placeholder="Alternative title / subtitle"
              />
            </div>
            <div className="song-page__field song-page__field--flex2">
              <label htmlFor="song-artist">Artist</label>
              <input
                id="song-artist"
                type="text"
                value={song.artist || ""}
                onChange={(e) => setSong((prev) => ({ ...prev, artist: e.target.value }))}
                placeholder="Artist name"
              />
            </div>
            <div className="song-page__field song-page__field--flex1">
              <label htmlFor="song-key">Key</label>
              <input
                id="song-key"
                type="text"
                value={song.key || ""}
                onChange={(e) => setSong((prev) => ({ ...prev, key: e.target.value }))}
                placeholder="G"
              />
            </div>
            <div className="song-page__field song-page__field--flex1">
              <label htmlFor="song-change-key">Change key</label>
              <select
                id="song-change-key"
                value=""
                disabled={!keyChoices(currentKey).length}
                title={
                  keyChoices(currentKey).length
                    ? "Rewrite the chords in another key"
                    : "Enter the song's key to change it"
                }
                onChange={(event) => changeKey(Number(event.target.value))}
              >
                <option value="">{keyChoices(currentKey).length ? `From ${currentKey}…` : "Key needed"}</option>
                {keyChoices(currentKey).map((choice) => (
                  <option key={choice.key} value={choice.delta}>
                    {choice.key} ({choice.delta > 0 ? "+" : "−"}
                    {Math.abs(choice.delta)})
                  </option>
                ))}
              </select>
            </div>
          </div>
          {keyMessage && <output className="song-page__key-message">{keyMessage}</output>}

          {/* Row 2: Tempo, Standard transposition, Time, Tags */}
          <div className="song-page__meta-row">
            <div className="song-page__field song-page__field--flex1">
              <label htmlFor="song-tempo">Tempo (BPM)</label>
              <input
                id="song-tempo"
                type="number"
                value={song.tempo || ""}
                onChange={(e) =>
                  setSong((prev) => ({
                    ...prev,
                    tempo: e.target.value ? Number(e.target.value) : undefined,
                  }))
                }
                placeholder="120"
                min={MIN_BPM}
                max={MAX_BPM}
              />
            </div>
            <div className="song-page__field song-page__field--flex1">
              <label htmlFor="song-default-transpose">Standard transposition</label>
              <input
                id="song-default-transpose"
                type="number"
                value={song.defaultTranspose ?? 0}
                onChange={(e) =>
                  setSong((prev) => ({
                    ...prev,
                    defaultTranspose: e.target.value ? Number(e.target.value) : 0,
                  }))
                }
                placeholder="0"
                min="-24"
                max="24"
              />
            </div>
            <div className="song-page__field song-page__field--flex1">
              <label htmlFor="song-time">Time</label>
              <input
                id="song-time"
                type="text"
                value={song.time || ""}
                onChange={(e) => setSong((prev) => ({ ...prev, time: e.target.value }))}
                placeholder="4/4"
              />
            </div>
            <div className="song-page__field song-page__field--flex3">
              <label htmlFor="song-tag">Tags</label>
              <div className="song-page__tags-row">
                <div className="song-page__tags-input">
                  <input
                    id="song-tag"
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                    placeholder="Add tag…"
                  />
                  <button type="button" onClick={handleAddTag} aria-label="Add tag" disabled={!tagInput.trim()}>
                    +
                  </button>
                </div>
                {song.tags && song.tags.length > 0 && (
                  <div className="song-page__tags">
                    {song.tags.map((tag) => (
                      <span key={tag} className="song-page__tag">
                        {tag}
                        <button type="button" onClick={() => handleRemoveTag(tag)} aria-label={`Remove tag ${tag}`}>
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Editor mode toggle */}
          <div className="song-page__mode-toggle">
            <button
              type="button"
              className={`song-page__mode-btn ${editorMode === "simple" ? "song-page__mode-btn--active" : ""}`}
              onClick={() => switchEditorMode("simple")}
              aria-pressed={editorMode === "simple"}
            >
              Simple
            </button>
            <button
              type="button"
              className={`song-page__mode-btn ${editorMode === "advanced" ? "song-page__mode-btn--active" : ""}`}
              onClick={() => switchEditorMode("advanced")}
              aria-pressed={editorMode === "advanced"}
            >
              Advanced (ChordPro)
            </button>
          </div>
          {simpleChanges.length > 0 && (
            <p className="song-page__mode-note" role={editorMode === "simple" ? "alert" : undefined}>
              {editorMode === "simple"
                ? `Saving from Simple will change ${listPhrase(simpleChanges)}. Use Advanced (ChordPro) to keep the song exactly as it is.`
                : `This song opens in Advanced (ChordPro) because the simple editor would change ${listPhrase(simpleChanges)}.`}
            </p>
          )}

          {/* Content editor */}
          <div className="song-page__content-area">
            {editorMode === "simple" ? (
              <div
                className={`song-page__simple-editor ${isResizing ? "song-page__simple-editor--resizing" : ""}`}
                ref={splitContainerRef}
              >
                <div className="song-page__simple-input" style={{ flex: `0 0 calc(${splitRatio * 100}% - 3px)` }}>
                  <label htmlFor="simple-content">
                    Lyrics with chords
                    <span className="song-page__hint">Type chords on lines above lyrics</span>
                  </label>
                  <textarea
                    id="simple-content"
                    value={simpleContent}
                    onChange={(e) => setSimpleContent(e.target.value)}
                    placeholder={`   Am       C/G       F    C
Let it be, let it be, let it be, let it be
    C     G        F   C/E Dm C
Whisper words of wisdom, let it be`}
                  />
                </div>
                {/* biome-ignore lint/a11y/useSemanticElements: custom resize handle */}
                <div
                  className={`song-page__resize-handle ${isResizing ? "song-page__resize-handle--active" : ""}`}
                  onMouseDown={handleResizeStart}
                  role="separator"
                  aria-label="Resize editor and preview"
                  aria-orientation="vertical"
                  aria-valuenow={splitRatio * 100}
                  aria-valuemin={20}
                  aria-valuemax={80}
                  onKeyDown={(event) => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                    event.preventDefault();
                    setSplitRatio((ratio) =>
                      event.key === "Home"
                        ? 0.2
                        : event.key === "End"
                          ? 0.8
                          : Math.max(0.2, Math.min(0.8, ratio + (event.key === "ArrowRight" ? 0.05 : -0.05))),
                    );
                  }}
                  tabIndex={0}
                />
                <div
                  className="song-page__simple-preview"
                  style={{ flex: `0 0 calc(${(1 - splitRatio) * 100}% - 3px)` }}
                >
                  <div className="label">Preview</div>
                  <div
                    className="song-page__preview-content"
                    // Sanitized HTML from chord engine
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                </div>
              </div>
            ) : (
              <div className="song-page__advanced-editor">
                <label htmlFor="advanced-content">
                  ChordPro format
                  <a
                    href="https://www.chordpro.org/chordpro/chordpro-introduction/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Learn ChordPro
                  </a>
                </label>
                <textarea
                  id="advanced-content"
                  value={song.content || ""}
                  onChange={(event) => {
                    const content = event.target.value;
                    setSong((previous) => {
                      const oldMetadata = extractMetadata(previous.content || "");
                      const newMetadata = extractMetadata(content);
                      // Reflect pasted/edited directives in the form, while preserving form edits
                      // when the raw directive is unchanged or absent.
                      const changedMetadata = Object.fromEntries(
                        Object.entries(newMetadata).filter(
                          ([key, value]) => value !== undefined && value !== oldMetadata[key as keyof SongMetadata],
                        ),
                      );
                      const removedMetadata = Object.fromEntries(
                        extendedMetadataFields
                          .filter((key) => oldMetadata[key] !== undefined && newMetadata[key] === undefined)
                          .map((key) => [key, undefined]),
                      );
                      return { ...previous, ...removedMetadata, ...changedMetadata, content };
                    });
                  }}
                  placeholder={`{start_of_verse: Verse 1}
[G]Amazing [G7]grace, how [C]sweet the [G]sound
That [G]saved a [Em]wretch like [D]me
{end_of_verse}

{start_of_chorus: Chorus}
[C]This is the [G]chorus
{end_of_chorus}`}
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <SongView
          headerControls={headerControls}
          readingKey={occurrence.list ? `setlist:${occurrence.list.id}:${occurrenceIndex}:${id}` : `song:${id}`}
          key={`${id}:${searchParams.get("setlist")}:${occurrenceIndex}`}
          content={song.content || ""}
          transposeValue={occurrence.list ? effectiveTranspose(song, occurrence.setting) : readingTranspose}
          onTransposeChange={occurrence.list ? (value) => void occurrence.transpose(value, song) : setReadingTranspose}
        />
      )}
    </div>
  );
};
