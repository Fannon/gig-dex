import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { ActionIcon } from "../components/ActionIcon";
import type { LibraryWorkspaceContext } from "../components/LibraryWorkspace";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import {
  addSetlist,
  deleteSetlist,
  duplicateSetlist,
  getAllSetlists,
  getAllSongs,
  getSong,
  LIBRARY_CHANGED_EVENT,
  restoreSetlist,
  type Setlist,
  type SetlistSongSettings,
  type Song,
  updateSetlist,
} from "../db";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import { useUnsavedEdits } from "../hooks/useUnsavedEdits";
import { displayCalendarDate, isCalendarDate, localCalendarDate } from "../utils/calendarDate";
import { confirmAction, discardChangesRequest } from "../utils/confirm";
import { EditConflict, requireUnchanged } from "../utils/editConflict";
import { createLibrarySearch } from "../utils/librarySearch";
import { recordFingerprint } from "../utils/recordFingerprint";
import { summarizeSetlistPacing } from "../utils/setlistPacing";
import {
  defaultSongSetting,
  effectiveTranspose,
  entrySetting,
  occurrenceSettings,
  requireSameSetlistEntries,
  setlistEntriesVersion,
  settingLabel,
  songSettingDetails,
} from "../utils/setlistSettings";
import { readSongDrag, songDragType, writeSongDrag } from "../utils/songDrag";
import { showToast } from "../utils/toast";
import "./SetlistsPage.scss";

const SongView = lazy(() => import("../components/SongView").then((module) => ({ default: module.SongView })));

type Panel = "content" | "preview";
type Draft = {
  name: string;
  tags: string;
  description: string;
  date: string;
  initialDate?: string;
  original?: Setlist;
};
const emptyDraft: Draft = { name: "", tags: "", description: "", date: "" };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const setlistDetails = (list: Setlist) => [list.name, list.date, list.description ?? "", list.tags ?? []];

export const SetlistsPage = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { sidebarHost, sidebarOpen, setSidebarOpen } = useOutletContext<LibraryWorkspaceContext>();
  const [searchParams] = useSearchParams();
  const routeSongIndex = Number(searchParams.get("song") ?? 0);
  const [setlists, setSetlists] = useState<Setlist[]>([]);
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState("updated");
  const [panel, setPanel] = useState<Panel>("content");
  const [songIndex, setSongIndex] = useState(0);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewControls, setPreviewControls] = useState<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [addingSongs, setAddingSongs] = useState(false);
  const [songSearch, setSongSearch] = useState("");
  const routeQuery = searchParams.get("q") ?? "";
  useEffect(() => {
    setSearch(routeQuery);
  }, [routeQuery]);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      Promise.all([getAllSetlists(), getAllSongs()])
        .then(([lists, library]) => {
          if (!cancelled) {
            setSetlists(lists);
            setSongs(library);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setError("Could not load your library. Reload to try again.");
            setLoading(false);
          }
        });
    void load();
    window.addEventListener(LIBRARY_CHANGED_EVENT, load);
    return () => {
      window.removeEventListener(LIBRARY_CHANGED_EVENT, load);
      cancelled = true;
    };
  }, []);

  const ordered = useMemo(
    () =>
      [...setlists].sort((a, b) => {
        if (sort === "date") return (b.date ?? "").localeCompare(a.date ?? "") || collator.compare(a.name, b.name);
        if (sort === "name") return collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
        if (sort === "name-desc") return collator.compare(b.name, a.name) || a.id.localeCompare(b.id);
        if (sort === "songs") return b.songIds.length - a.songIds.length || collator.compare(a.name, b.name);
        return b.lastModified.localeCompare(a.lastModified) || collator.compare(a.name, b.name);
      }),
    [setlists, sort],
  );
  const tags = useMemo(
    () => [...new Set(setlists.flatMap((list) => list.tags ?? []))].sort(collator.compare),
    [setlists],
  );

  const filtered = useMemo(() => {
    const matches = createLibrarySearch(search);
    return ordered.filter((list) => {
      const text = [list.name, list.date ?? "", list.description ?? "", ...(list.tags ?? [])].join(" ");
      return (!tag || list.tags?.includes(tag)) && matches(text, list.tags ?? [], list.songIds);
    });
  }, [ordered, tag, search]);
  const selected = setlists.find((list) => list.id === id) ?? (!id ? filtered[0] : undefined);
  const songMap = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const preview = selected ? songMap.get(selected.songIds[songIndex]) : undefined;
  const [{ chordMode }] = useReadingPreferences();
  const keyFlow = useMemo(() => {
    if (!selected?.songIds.length) return [];
    return selected.songIds
      .map((songId, idx) => {
        const song = songMap.get(songId);
        if (!song) return null;
        return songSettingDetails(song, selected.songSettings?.[idx], chordMode).key;
      })
      .filter((key): key is string => !!key && key !== "Unknown key");
  }, [selected, songMap, chordMode]);
  const pacing = useMemo(
    () =>
      selected?.songIds.length ? summarizeSetlistPacing(selected.songIds.map((songId) => songMap.get(songId))) : null,
    [selected, songMap],
  );
  const originalDraft = draft?.original;
  const dirtyDraft =
    !!draft &&
    (draft.name !== (originalDraft?.name ?? "") ||
      draft.tags !== (originalDraft?.tags?.join(", ") ?? "") ||
      draft.description !== (originalDraft?.description ?? "") ||
      draft.date !== (originalDraft?.date ?? draft.initialDate ?? ""));
  const allowLeave = useUnsavedEdits(dirtyDraft);
  const openNewDraft = () => {
    const date = localCalendarDate();
    setDraft({ ...emptyDraft, date, initialDate: date });
  };
  const closeDraft = async () => {
    if (dirtyDraft && !(await confirmAction(discardChangesRequest))) return;
    allowLeave();
    setDraft(null);
  };
  const availableSongs = useMemo(() => {
    const matches = createLibrarySearch(songSearch);
    return songs
      .filter((song) => {
        const text = [song.title, song.subtitle ?? "", song.artist, ...song.tags].join(" ");
        return matches(text, song.tags);
      })
      .sort((a, b) => collator.compare(a.title, b.title));
  }, [songs, songSearch]);

  const select = (listId: string, keepSearch = true) => {
    const params = new URLSearchParams();
    if (keepSearch && search.trim()) params.set("q", search.trim());
    navigate(`/setlist/${listId}${params.size ? `?${params}` : ""}`);
    setSongIndex(0);
    setPanel("content");
  };
  // Route navigation (including browser Back) resets occurrence selection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Route identity resets selection.
  useEffect(() => {
    setSongIndex(Number.isInteger(routeSongIndex) && routeSongIndex >= 0 ? routeSongIndex : 0);
    if (searchParams.has("song")) setPanel("preview");
  }, [id, routeSongIndex, searchParams]);
  // Clamp after applying the route selection, including navigation between equally sized sets.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Route changes can reset the index without changing the song count.
  useEffect(() => {
    if (selected?.songIds.length !== undefined)
      setSongIndex((index) => Math.max(0, Math.min(index, selected.songIds.length - 1)));
  }, [selected?.songIds.length, id, routeSongIndex]);

  const mutate = async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof EditConflict ? error.message : "Could not save this change. Please try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const saveSongs = async (
    songIds: string[],
    index = songIndex,
    songSettings = selected ? occurrenceSettings(selected) : [],
  ) => {
    if (!selected) return;
    await updateSetlist(selected.id, (latest) => {
      requireSameSetlistEntries(selected, latest);
      return {
        songIds,
        songSettings: songIds.map((id, index) => songSettings[index] ?? defaultSongSetting(songMap.get(id))),
      };
    });
    setSetlists(await getAllSetlists());
    setSongIndex(Math.max(0, Math.min(index, songIds.length - 1)));
  };
  const saveTranspose = (transpose: number) =>
    mutate(async () => {
      if (!selected) return;
      await updateSetlist(selected.id, (latest) => {
        requireSameSetlistEntries(selected, latest);
        const settings: SetlistSongSettings[] = occurrenceSettings(latest);
        settings[songIndex] = entrySetting(songMap.get(latest.songIds[songIndex]), transpose);
        return { songSettings: settings };
      });
      setSetlists(await getAllSetlists());
    });
  const saveDraft = () =>
    mutate(async () => {
      if (!draft?.name.trim()) return;
      if (draft.date && !isCalendarDate(draft.date)) throw new Error("Enter a valid date as YYYY-MM-DD.");
      const data = {
        name: draft.name.trim(),
        tags: [
          ...new Set(
            draft.tags
              .split(",")
              .map((value) => value.trim())
              .filter(Boolean),
          ),
        ],
        description: draft.description.trim(),
        date: draft.date || undefined,
      };
      const original = draft.original;
      let listId: string;
      if (original) {
        listId = original.id;
        await updateSetlist(listId, (latest) => {
          requireUnchanged(
            setlistDetails(original),
            setlistDetails(latest),
            "Setlist details changed elsewhere. Your draft is still here. Copy your edits before closing and reopening it.",
          );
          return data;
        });
      } else {
        listId = await addSetlist({ ...data, songIds: [] });
      }
      setSetlists(await getAllSetlists());
      allowLeave();
      setDraft(null);
      setSearch("");
      setTag("");
      select(listId, false);
    });
  const duplicate = () =>
    mutate(async () => {
      if (!selected) return;
      const base = `${selected.name} (copy)`;
      let name = base;
      let count = 2;
      while (setlists.some((list) => list.name === name)) name = `${base} ${count++}`;
      const listId = await duplicateSetlist(selected.id, name);
      setSetlists(await getAllSetlists());
      setSearch("");
      setTag("");
      select(listId, false);
    });
  const remove = (original: Setlist) => {
    void mutate(async () => {
      const deleted = await deleteSetlist(original.id, (latest) =>
        requireUnchanged(
          recordFingerprint(original),
          recordFingerprint(latest),
          "This setlist changed elsewhere. Close and reopen the editor to review it before deleting.",
        ),
      );
      allowLeave();
      setDraft(null);
      if (deleted)
        showToast({
          message: `Deleted “${deleted.name}”. Your songs stay in the library.`,
          actionLabel: "Undo",
          action: async () => {
            await restoreSetlist(deleted);
            navigate(`/setlist/${deleted.id}`);
          },
        });
      const remaining = await getAllSetlists();
      setSetlists(remaining);
      navigate(remaining.length ? `/setlist/${remaining[remaining.length - 1].id}` : "/setlists");
      setSongIndex(0);
      setPanel("content");
    });
  };
  const reorder = (from: number, to: number) =>
    mutate(async () => {
      if (!selected || to < 0 || to >= selected.songIds.length) return;
      const ids = [...selected.songIds];
      const [moved] = ids.splice(from, 1);
      ids.splice(to, 0, moved);
      const settings = occurrenceSettings(selected);
      const [setting] = settings.splice(from, 1);
      settings.splice(to, 0, setting);
      const next =
        songIndex === from
          ? to
          : from < songIndex && songIndex <= to
            ? songIndex - 1
            : to <= songIndex && songIndex < from
              ? songIndex + 1
              : songIndex;
      await saveSongs(ids, next, settings);
    });

  const dropSong = (event: React.DragEvent, slot: number) => {
    event.preventDefault();
    event.stopPropagation();
    setDropSlot(null);
    const source = readSongDrag(event);
    if (!selected || !source) return;
    void mutate(async () => {
      const ids = [...selected.songIds];
      const settings = occurrenceSettings(selected);
      let next = songIndex;
      if (source.listId === selected.id && source.index !== undefined) {
        if (source.entriesVersion) requireSameSetlistEntries(source.entriesVersion, selected);
        if (ids[source.index] !== source.songId) throw new Error("Setlist order changed during drag");
        const to = Math.min(slot > source.index ? slot - 1 : slot, ids.length - 1);
        if (to === source.index) return;
        const [moved] = ids.splice(source.index, 1);
        ids.splice(to, 0, moved);
        const [setting] = settings.splice(source.index, 1);
        settings.splice(to, 0, setting);
        next =
          songIndex === source.index
            ? to
            : source.index < songIndex && songIndex <= to
              ? songIndex - 1
              : to <= songIndex && songIndex < source.index
                ? songIndex + 1
                : songIndex;
      } else {
        const added = await getSong(source.songId);
        if (!added) throw new Error("Song no longer exists");
        const to = Math.max(0, Math.min(slot, ids.length));
        ids.splice(to, 0, added.id);
        settings.splice(to, 0, defaultSongSetting(added));
        if (ids.length > 1 && songIndex >= to) next++;
      }
      await saveSongs(ids, next, settings);
    });
  };
  const dragOver = (event: React.DragEvent, slot: number) => {
    if (busyRef.current || !event.dataTransfer.types.includes(songDragType)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropSlot(slot);
  };

  const setlistLibrary = (
    <section className="setlists-sidebar" aria-label="Setlist library">
      <div className="library-sidebar__heading-row">
        <h2 className="library-sidebar__heading">
          <span>Setlists</span>
          <span>{setlists.length}</span>
        </h2>
        <button
          type="button"
          className="library-sidebar__add"
          aria-label="New setlist"
          title="New setlist"
          onClick={() => openNewDraft()}
        >
          +
        </button>
      </div>
      <div className="library-sidebar__panel setlists-sidebar__panel">
        <div className="setlists-sidebar__filters">
          <label className="sr-only" htmlFor="setlist-search">
            Search setlists
          </label>
          <input
            id="setlist-search"
            type="search"
            placeholder="Name, date, or #tag…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="setlists-sidebar__filter-row">
            <label>
              <span>Sort</span>
              <select aria-label="Sort" value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="updated">Recently updated</option>
                <option value="date">Gig date (newest first)</option>
                <option value="name">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="songs">Most songs</option>
              </select>
            </label>
            <label>
              <span>Tags</span>
              <select aria-label="Tags" value={tag} onChange={(event) => setTag(event.target.value)}>
                <option value="">All tags</option>
                {tags.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="library-sidebar__links setlists-sidebar__list">
          {loading ? (
            <p className="setlists-sidebar__empty">Loading setlists…</p>
          ) : !setlists.length ? (
            <div className="setlists-sidebar__empty">
              <h3>No setlists yet</h3>
              <p>Create a setlist for your next gig.</p>
              <button type="button" className="setlists-sidebar__create" onClick={() => openNewDraft()}>
                Create setlist
              </button>
            </div>
          ) : !filtered.length ? (
            <p className="setlists-sidebar__empty">No matching setlists. Try another name or tag.</p>
          ) : (
            filtered.map((list) => (
              <button
                type="button"
                key={list.id}
                className="setlists-page__item"
                aria-pressed={selected?.id === list.id}
                onClick={() => select(list.id)}
              >
                <h3>{list.name}</h3>
                <small>
                  {list.songIds.length} {list.songIds.length === 1 ? "song" : "songs"} ·{" "}
                  {list.date ? displayCalendarDate(list.date) : new Date(list.lastModified).toLocaleDateString()}
                </small>
                {list.description && <small className="setlists-page__description">{list.description}</small>}
                {!!list.tags?.length && (
                  <span className="setlists-page__tags">
                    {list.tags.map((value) => (
                      <span key={value}>{value}</span>
                    ))}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </section>
  );

  return (
    <div className="setlists-page" data-panel={panel}>
      {sidebarHost && createPortal(setlistLibrary, sidebarHost)}
      <header className="setlists-page__header">
        {selected ? (
          <>
            <div className="setlists-page__title-row">
              <h1 className="setlists-page__title">{selected.name}</h1>
              <span className="setlists-page__meta">
                {selected.songIds.length} {selected.songIds.length === 1 ? "song" : "songs"}
              </span>
              {pacing && (
                <span
                  className="setlists-page__meta"
                  title={
                    pacing.estimatedCount
                      ? `Includes ~3:30 estimate for ${pacing.estimatedCount} ${pacing.estimatedCount === 1 ? "song" : "songs"} without duration`
                      : "Total duration from song metadata"
                  }
                >
                  {pacing.formattedDuration}
                </span>
              )}
              {selected.date && (
                <time className="setlists-page__meta" dateTime={selected.date}>
                  {displayCalendarDate(selected.date)}
                </time>
              )}
              {!!selected.tags?.length && (
                <div className="setlists-page__tags setlists-page__tags--inline">
                  {selected.tags.map((value) => (
                    <span key={value}>{value}</span>
                  ))}
                </div>
              )}
            </div>
            <div className="setlists-page__actions">
              {selected.songIds.length > 0 && (
                <Link
                  className="setlists-page__btn setlists-page__btn--secondary setlists-page__btn--icon setlists-page__print"
                  to={`/print/setlist/${selected.id}`}
                  aria-label="Print"
                  title="Print setlist or save as PDF"
                >
                  <ActionIcon name="print" />
                </Link>
              )}
              <button
                type="button"
                className="setlists-page__btn setlists-page__btn--secondary setlists-page__btn--icon"
                disabled={busy}
                aria-label="Duplicate"
                title="Duplicate setlist"
                onClick={duplicate}
              >
                <ActionIcon name="copy" />
              </button>
              <button
                type="button"
                className="setlists-page__btn setlists-page__btn--secondary"
                disabled={busy}
                onClick={() =>
                  setDraft({
                    original: selected,
                    name: selected.name,
                    tags: selected.tags?.join(", ") ?? "",
                    description: selected.description ?? "",
                    date: selected.date ?? "",
                  })
                }
              >
                <ActionIcon name="edit" />
                Edit
              </button>
              {selected.songIds.length > 0 && (
                <Link
                  className="setlists-page__btn setlists-page__btn--secondary setlists-page__perform"
                  to={`/perform/setlist/${selected.id}`}
                >
                  <ActionIcon name="perform" />
                  Perform
                </Link>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="setlists-page__title-row">
              <h1 className="setlists-page__title">Setlists</h1>
            </div>
            {!sidebarOpen && (
              <div className="setlists-page__actions">
                <button
                  type="button"
                  className="setlists-page__btn setlists-page__btn--primary"
                  onClick={() => openNewDraft()}
                >
                  <ActionIcon name="add" />
                  New setlist
                </button>
              </div>
            )}
          </>
        )}
      </header>
      {error && !draft && !addingSongs && (
        <p className="setlists-page__error" role="alert">
          {error}
        </p>
      )}
      <nav className="setlists-page__tabs" aria-label="Setlist panels">
        <button
          type="button"
          className="setlists-page__tab-library"
          aria-controls="library-sidebar"
          aria-expanded={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          Setlists
        </button>
        {(
          [
            ["content", "Songs"],
            ["preview", "Preview"],
          ] as const
        ).map(([value, label]) => (
          <button type="button" key={value} aria-pressed={panel === value} onClick={() => setPanel(value)}>
            {label}
          </button>
        ))}
      </nav>
      <main className="setlists-page__workspace" aria-busy={loading}>
        <section className="setlists-page__content" aria-label="Setlist content">
          {selected ? (
            <>
              <div className="setlists-page__pane-header">
                <div className="setlists-page__pane-heading">
                  <h2>Songs</h2>
                  <span className="setlists-page__pane-count">{selected.songIds.length}</span>
                </div>
                <button
                  type="button"
                  className="setlists-page__btn setlists-page__btn--primary"
                  disabled={busy}
                  onClick={() => {
                    setSongSearch("");
                    setAddingSongs(true);
                  }}
                >
                  <ActionIcon name="add" />
                  Add songs
                </button>
              </div>
              {selected.description && <p className="setlists-page__description-banner">{selected.description}</p>}
              {(keyFlow.length > 1 || (pacing && pacing.knownTempos.length > 0)) && (
                <div className="setlists-page__key-flow">
                  {keyFlow.length > 1 && (
                    <span className="setlists-page__flow-group">
                      <span className="setlists-page__key-flow-label">Key flow</span>{" "}
                      <span className="setlists-page__key-flow-list">{keyFlow.join(" → ")}</span>
                    </span>
                  )}
                  {pacing && pacing.knownTempos.length > 0 && (
                    <span className="setlists-page__flow-group">
                      <span className="setlists-page__key-flow-label">Tempo</span>{" "}
                      <span className="setlists-page__tempo-flow-list">
                        {pacing.tempos.map((t) => (t === null ? "—" : t)).join(" → ")} BPM
                      </span>
                    </span>
                  )}
                </div>
              )}
              <ol
                className="setlists-page__songs"
                onDragOver={(event) => dragOver(event, selected.songIds.length)}
                onDrop={(event) => dropSong(event, selected.songIds.length)}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropSlot(null);
                }}
              >
                {!selected.songIds.length && <li className="setlists-page__empty">No songs in this setlist</li>}
                {selected.songIds.map((songId, index) => {
                  const song = songMap.get(songId);
                  return (
                    <li
                      // Stateless rows represent ordered occurrences, including repeated song IDs.
                      key={`${songId}-${index}`}
                      className="setlists-page__song"
                      data-selected={songIndex === index}
                      data-drop-before={dropSlot === index}
                      data-drop-after={index === selected.songIds.length - 1 && dropSlot === index + 1}
                    >
                      <button
                        type="button"
                        className="setlists-page__song-select"
                        draggable={!busy}
                        title="Drag to reorder"
                        onDragStart={(event) =>
                          writeSongDrag(
                            event,
                            { songId, listId: selected.id, index, entriesVersion: setlistEntriesVersion(selected) },
                            song?.title ?? "Song",
                          )
                        }
                        onDragEnd={() => setDropSlot(null)}
                        onDragOver={(event) => {
                          const box = event.currentTarget.closest("li")?.getBoundingClientRect();
                          dragOver(event, index + (box && event.clientY > box.y + box.height / 2 ? 1 : 0));
                        }}
                        onDrop={(event) => dropSong(event, dropSlot ?? index)}
                        onClick={() => {
                          setSongIndex(index);
                          setPanel("preview");
                        }}
                        aria-pressed={songIndex === index}
                      >
                        <span className="setlists-page__song-number">{index + 1}</span>
                        <span>
                          <strong>{song?.title ?? "Missing song"}</strong>
                          <small>{song?.artist ?? "This song is no longer in your library"}</small>
                          <small>{settingLabel(song, selected.songSettings?.[index])}</small>
                        </span>
                      </button>
                      <div className="setlists-page__song-actions">
                        <button
                          type="button"
                          disabled={busy || index === 0}
                          aria-label={`Move song ${index + 1} up`}
                          title="Move up"
                          onClick={() => void reorder(index, index - 1)}
                        >
                          <ActionIcon name="arrowUp" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || index === selected.songIds.length - 1}
                          aria-label={`Move song ${index + 1} down`}
                          title="Move down"
                          onClick={() => void reorder(index, index + 1)}
                        >
                          <ActionIcon name="arrowDown" />
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={busy}
                          aria-label={`Remove song ${index + 1}`}
                          title="Remove from setlist"
                          onClick={() =>
                            void mutate(() =>
                              saveSongs(
                                selected.songIds.filter((_, position) => position !== index),
                                songIndex > index ? songIndex - 1 : songIndex,
                                occurrenceSettings(selected).filter((_, position) => position !== index),
                              ),
                            )
                          }
                        >
                          <ActionIcon name="cancel" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <div className="setlists-page__empty">
              {id && !loading ? (
                "This setlist no longer exists. Select another setlist."
              ) : !loading && !setlists.length && !sidebarOpen ? (
                <>
                  <h3>No setlists yet</h3>
                  <p>Create a setlist for your next gig.</p>
                  <button type="button" className="primary" onClick={() => openNewDraft()}>
                    Create setlist
                  </button>
                </>
              ) : (
                "Select a setlist to start planning."
              )}
            </div>
          )}
        </section>
        <section className="setlists-page__preview" aria-label="Song preview">
          {preview ? (
            <>
              <header className="setlists-page__preview-header">
                <div className="setlists-page__preview-title">
                  <h2>{preview.title}</h2>
                  {preview.artist && <span className="setlists-page__preview-artist">{preview.artist}</span>}
                  {previewKey && (
                    <span className="setlists-page__preview-key" title="Key">
                      {previewKey}
                    </span>
                  )}
                </div>
                <div className="setlists-page__preview-actions">
                  <div className="setlists-page__preview-controls" ref={setPreviewControls} />
                  <Link
                    className="setlists-page__btn setlists-page__btn--secondary"
                    to={`/song/${preview.id}?setlist=${selected?.id}&occurrence=${songIndex}`}
                  >
                    <ActionIcon name="open" />
                    Open song
                  </Link>
                </div>
              </header>
              <Suspense fallback={<output className="setlists-page__empty">Loading song…</output>}>
                <SongView
                  key={`${selected?.id}:${songIndex}:${preview.id}`}
                  content={preview.content}
                  transposeValue={effectiveTranspose(preview, selected?.songSettings?.[songIndex])}
                  onTransposeChange={(transpose) => void saveTranspose(transpose)}
                  fitToScreen={false}
                  onKeyChange={setPreviewKey}
                  headerControls={previewControls}
                />
              </Suspense>
            </>
          ) : (
            <div className="setlists-page__empty">
              <h2>Song preview</h2>
              <p>Select a song to see its lyrics and chords.</p>
            </div>
          )}
        </section>
      </main>
      {draft && (
        <WorkspaceDialog title={draft.original ? "Edit setlist" : "New setlist"} onClose={() => void closeDraft()}>
          {error && <p role="alert">{error}</p>}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveDraft();
            }}
          >
            <label>
              Name
              <input
                required
                placeholder="Setlist name"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label>
              Date
              <input
                type="text"
                placeholder="YYYY-MM-DD"
                inputMode="numeric"
                pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}"
                maxLength={10}
                value={draft.date}
                onChange={(event) => {
                  const date = event.target.value;
                  event.target.setCustomValidity(
                    date && !isCalendarDate(date) ? "Enter a valid date as YYYY-MM-DD." : "",
                  );
                  setDraft({ ...draft, date });
                }}
              />
            </label>
            <label>
              Tags
              <input
                aria-label="Tags"
                placeholder="e.g. acoustic, wedding"
                value={draft.tags}
                onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
              />
              <small>Separate tags with commas.</small>
            </label>
            <label>
              Description
              <textarea
                rows={3}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <div className="setlists-page__modal-actions">
              {draft.original && (
                <button
                  type="button"
                  className="setlists-page__btn setlists-page__btn--danger setlists-page__modal-delete"
                  disabled={busy}
                  onClick={() => draft.original && remove(draft.original)}
                >
                  <ActionIcon name="delete" />
                  Delete setlist
                </button>
              )}
              <button type="button" onClick={() => void closeDraft()}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={busy || !draft.name.trim()}>
                {draft.original ? "Save changes" : "Create"}
              </button>
            </div>
          </form>
        </WorkspaceDialog>
      )}
      {addingSongs && (
        <WorkspaceDialog title="Add songs" onClose={() => setAddingSongs(false)}>
          {error && <p role="alert">{error}</p>}
          <label>
            Search songs
            <input
              type="search"
              placeholder="Title, artist, or #tag…"
              value={songSearch}
              onChange={(event) => setSongSearch(event.target.value)}
            />
          </label>
          <p className="setlists-page__hint">
            Add multiple songs, including repeats. Your song library stays unchanged.
          </p>
          <ul className="setlists-page__picker">
            {availableSongs.map((song) => (
              <li key={song.id}>
                <span>
                  <strong>{song.title}</strong>
                  <small>{song.artist}</small>
                </span>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  aria-label={`Add ${song.title}`}
                  onClick={() =>
                    void mutate(async () => {
                      if (!selected) return;
                      await updateSetlist(selected.id, (latest) => ({
                        songIds: [...latest.songIds, song.id],
                        songSettings: [...occurrenceSettings(latest), defaultSongSetting(song)],
                      }));
                      setSetlists(await getAllSetlists());
                    })
                  }
                >
                  Add{selected?.songIds.includes(song.id) ? " again" : ""}
                </button>
              </li>
            ))}
          </ul>
          {!availableSongs.length && (
            <p>{songs.length ? "No songs match your search." : "Your library is empty. Add songs first."}</p>
          )}
          <div className="setlists-page__modal-actions">
            <button type="button" onClick={() => setAddingSongs(false)}>
              Done
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </div>
  );
};
