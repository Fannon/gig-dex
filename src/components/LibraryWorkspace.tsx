import { type CSSProperties, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  getAllSetlists,
  getAllSongs,
  getSong,
  LIBRARY_CHANGED_EVENT,
  type Setlist,
  type Song,
  updateSetlist,
} from "../db";
import { usePwaState } from "../pwa/lifecycle";
import { syncHosts } from "../sync";
import { CLIENT_CONFIG_EVENT } from "../sync/clientConfig";
import { getSyncConflicts } from "../sync/syncStore";
import { EditConflict } from "../utils/editConflict";
import { createLibrarySearch } from "../utils/librarySearch";
import {
  defaultSongSetting,
  occurrenceSettings,
  requireSameSetlistEntries,
  setlistEntriesVersion,
  settingLabel,
} from "../utils/setlistSettings";
import { readSongDrag, type SongDrag, songDragType, writeSongDrag } from "../utils/songDrag";
import { ActionIcon } from "./ActionIcon";
import { HighlightedText } from "./HighlightedText";
import { PwaStatus } from "./PwaStatus";
import "./LibraryWorkspace.scss";

const readPreference = (key: string, fallback = "") => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional preferences. */
  }
};

const searchShortcut = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl+K";
const isOverlaySidebar = () => window.matchMedia("(max-width: 800px)").matches;

export interface LibraryWorkspaceContext {
  songs: Song[];
  libraryLoading: boolean;
  libraryError: string;
  refreshLibrary: () => void;
  openLibrarySearch: () => void;
  sidebarHost: HTMLDivElement | null;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  currentSetlistId: string | undefined;
  currentSetlist: Setlist | undefined;
  setlists: Setlist[];
  songSetCounts: ReadonlyMap<string, number>;
  selectCurrentSetlist: (id: string) => void;
}

export function LibraryWorkspace() {
  const location = useLocation();
  const pwaIssue = !!usePwaState().error;
  const navigate = useNavigate();
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(readPreference("sidebar-width", "240"));
    return Number.isFinite(saved) ? Math.max(200, Math.min(480, saved)) : 240;
  });
  const resizing = useRef<{ x: number; width: number } | null>(null);
  const widthRef = useRef(sidebarWidth);
  const resizeSidebar = (width: number) => {
    const value = Math.max(200, Math.min(480, width));
    widthRef.current = value;
    setSidebarWidth(value);
  };
  const [songs, setSongs] = useState<Song[]>([]);
  const [lists, setLists] = useState<Setlist[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState("");
  const refreshSequence = useRef(0);
  const [error, setError] = useState("");
  const [syncNeedsAttention, setSyncNeedsAttention] = useState(false);
  const [folderPaused, setFolderPaused] = useState(false);
  const [syncRunning, setSyncRunning] = useState(() => syncHosts.some(({ manager }) => manager.getStatus().isSyncing));
  const [syncProgress, setSyncProgress] = useState("");
  const [syncConfigured, setSyncConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(() => !isOverlaySidebar() && readPreference("sidebar-open", "true") === "true");
  const [sidebarHost, setSidebarHost] = useState<HTMLDivElement | null>(null);
  const [songsExpanded, setSongsExpanded] = useState(() => readPreference("sidebar-songs", "true") === "true");
  const [listsExpanded, setListsExpanded] = useState(() => readPreference("sidebar-setlist", "true") === "true");
  const [chosen, setChosen] = useState(() => readPreference("sidebar-current-setlist"));
  const [songQuery, setSongQuery] = useState("");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const openLibrarySearch = useCallback(() => setSearchOpen(true), []);
  const dragged = useRef<SongDrag | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const performance = location.pathname.startsWith("/perform/");
  const songsPage = location.pathname === "/" || location.pathname.startsWith("/song/");
  const setlistsPage = /^\/setlists?(?:\/|$)/.test(location.pathname);
  const sidebarAvailable = !performance;
  const sidebarVisible = open && sidebarAvailable;
  // On phones the sidebar covers the destination. Only the setlist picker needs it on arrival.
  useEffect(() => {
    if (isOverlaySidebar()) setOpen(/^\/setlists\/?$/.test(location.pathname));
  }, [location]);
  const refresh = useCallback(() => {
    const sequence = ++refreshSequence.current;
    void Promise.all([getAllSongs(), getAllSetlists()])
      .then(([library, setlists]) => {
        if (sequence !== refreshSequence.current) return;
        setSongs(library.sort((a, b) => a.title.localeCompare(b.title)));
        setLists(setlists.sort((a, b) => a.name.localeCompare(b.name)));
        setLibraryError("");
        setLibraryLoading(false);
      })
      .catch(() => {
        if (sequence !== refreshSequence.current) return;
        setLibraryError("Could not load the library. Try again.");
        setLibraryLoading(false);
      });
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(LIBRARY_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      refreshSequence.current++;
      window.removeEventListener(LIBRARY_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  useEffect(() => {
    let disposed = false;
    const refreshSyncProgress = () => {
      setSyncProgress(
        syncHosts.map(({ manager }) => manager.getStatus()).find((status) => status.isSyncing)?.progress ?? "",
      );
    };
    const refreshSyncAttention = () => {
      refreshSyncProgress();
      setSyncRunning(syncHosts.some(({ manager }) => manager.getStatus().isSyncing));
      setSyncConfigured(syncHosts.some(({ provider }) => provider.isAuthenticated?.() || provider.getFolderName?.()));
      const paused = syncHosts.some(({ provider }) => provider.needsPermission?.());
      setFolderPaused(paused);
      const statusIssue =
        paused ||
        syncHosts.some(({ manager }) => {
          const status = manager.getStatus();
          return !!status.error || !!status.conflictCount;
        });
      void getSyncConflicts()
        .then((conflicts) => {
          if (!disposed) setSyncNeedsAttention(statusIssue || conflicts.length > 0);
        })
        .catch(() => {
          if (!disposed) setSyncNeedsAttention(statusIssue);
        });
    };
    refreshSyncAttention();
    void Promise.allSettled(syncHosts.map(({ provider }) => provider.ready)).then(() => {
      if (!disposed) refreshSyncAttention();
    });
    window.addEventListener("gigdex-sync-status", refreshSyncAttention);
    window.addEventListener("gigdex-sync-progress", refreshSyncProgress);
    window.addEventListener("storage", refreshSyncAttention);
    window.addEventListener(CLIENT_CONFIG_EVENT, refreshSyncAttention);
    window.addEventListener(LIBRARY_CHANGED_EVENT, refreshSyncAttention);
    // Folder permission can change outside the app (for example in the browser's site settings).
    const refocus = () =>
      void Promise.allSettled(syncHosts.map(({ provider }) => provider.refreshConnection?.())).then(() => {
        if (!disposed) refreshSyncAttention();
      });
    window.addEventListener("focus", refocus);
    return () => {
      disposed = true;
      window.removeEventListener("gigdex-sync-status", refreshSyncAttention);
      window.removeEventListener("gigdex-sync-progress", refreshSyncProgress);
      window.removeEventListener("storage", refreshSyncAttention);
      window.removeEventListener(CLIENT_CONFIG_EVENT, refreshSyncAttention);
      window.removeEventListener(LIBRARY_CHANGED_EVENT, refreshSyncAttention);
      window.removeEventListener("focus", refocus);
    };
  }, []);
  useEffect(() => {
    const routeList =
      /^\/(?:setlist|perform\/setlist)\/([^/]+)/.exec(location.pathname)?.[1] ??
      (location.pathname.startsWith("/song/") ? new URLSearchParams(location.search).get("setlist") : null);
    if (routeList) {
      setChosen(routeList);
      remember("sidebar-current-setlist", routeList);
    }
  }, [location.pathname, location.search]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    if (searchOpen) {
      dialog.current?.showModal();
      search.current?.focus();
      search.current?.select();
    } else dialog.current?.close();
  }, [searchOpen]);
  const current = lists.find((list) => list.id === chosen);
  const songParams = new URLSearchParams(location.search);
  const occurrence = Number(songParams.get("occurrence") ?? 0);
  const activeOccurrence =
    current && songParams.get("setlist") === current.id && location.pathname === `/song/${current.songIds[occurrence]}`
      ? occurrence
      : undefined;
  const setlistPanel = useRef<HTMLDivElement>(null);
  const setlistHeading = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<{ source: HTMLAnchorElement; index: number } | null>(null);
  useEffect(() => {
    const target = focusAfterEdit.current;
    if (busy || !target) return;
    focusAfterEdit.current = null;
    if (document.activeElement !== target.source && document.activeElement !== document.body) return;
    const links = setlistPanel.current?.querySelectorAll("a");
    if (links?.length) links[Math.min(target.index, links.length - 1)].focus();
    else setlistHeading.current?.focus();
  }, [busy]);
  const selectCurrentSetlist = useCallback((id: string) => {
    setChosen(id);
    remember("sidebar-current-setlist", id);
  }, []);
  const changeSetlist = async (songId?: string, from?: number, to?: number, remove?: number) => {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const ids = [...current.songIds];
      const settings = occurrenceSettings(current);
      if (songId) {
        const slot = to === undefined ? ids.length : Math.max(0, Math.min(to, ids.length));
        ids.splice(slot, 0, songId);
        const added = await getSong(songId);
        if (!added) throw new Error("Song no longer exists");
        settings.splice(slot, 0, defaultSongSetting(added));
      } else if (remove !== undefined && remove >= 0 && remove < ids.length) {
        ids.splice(remove, 1);
        settings.splice(remove, 1);
      } else if (
        from !== undefined &&
        from >= 0 &&
        from < ids.length &&
        to !== undefined &&
        to >= 0 &&
        to < ids.length
      ) {
        const [id] = ids.splice(from, 1);
        ids.splice(to, 0, id);
        const [setting] = settings.splice(from, 1);
        settings.splice(to, 0, setting);
      } else return;
      await updateSetlist(current.id, (latest) => {
        requireSameSetlistEntries(current, latest);
        return { songIds: ids, songSettings: settings };
      });
      const params = new URLSearchParams(location.search);
      if (activeOccurrence !== undefined) {
        let index = activeOccurrence;
        if (remove === index) {
          params.delete("setlist");
          params.delete("occurrence");
        } else {
          if (remove !== undefined && index > remove) index--;
          if (songId && to !== undefined && index >= to) index++;
          if (from !== undefined && to !== undefined) {
            if (index === from) index = to;
            else if (from < index && index <= to) index--;
            else if (to <= index && index < from) index++;
          }
          params.set("occurrence", String(index));
        }
        navigate(`${location.pathname}?${params}`, { replace: true });
      }
      setLists(await getAllSetlists());
    } catch (error) {
      focusAfterEdit.current = null;
      setError(error instanceof EditConflict ? error.message : "Could not update the setlist. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const finishDrag = () => {
    dragged.current = null;
    setDropSlot(null);
  };
  const drop = (slot: number, external?: ReturnType<typeof readSongDrag>) => {
    const source = external ?? dragged.current;
    finishDrag();
    if (!source || busy || !current) return;
    if (source.listId === current.id && source.index !== undefined) {
      if (source.entriesVersion !== setlistEntriesVersion(current)) {
        setError("The setlist songs changed elsewhere. Review the current order before trying again.");
        return;
      }
      const to = slot > source.index ? slot - 1 : slot;
      if (to !== source.index) void changeSetlist(undefined, source.index, to);
    } else if (source.songId) void changeSetlist(source.songId, undefined, slot);
  };
  const songMap = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const songSetCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const list of lists) for (const id of new Set(list.songIds)) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [lists]);
  const workspaceContext = useMemo<LibraryWorkspaceContext>(
    () => ({
      songs,
      libraryLoading,
      libraryError,
      refreshLibrary: refresh,
      openLibrarySearch,
      sidebarHost,
      sidebarOpen: open,
      setSidebarOpen: setOpen,
      currentSetlistId: current?.id,
      currentSetlist: current,
      setlists: lists,
      songSetCounts,
      selectCurrentSetlist,
    }),
    [
      songs,
      libraryLoading,
      libraryError,
      refresh,
      openLibrarySearch,
      sidebarHost,
      open,
      current,
      lists,
      songSetCounts,
      selectCurrentSetlist,
    ],
  );
  const filteredSongs = useMemo(() => {
    const matches = createLibrarySearch(songQuery);
    return songs.filter((song) =>
      matches([song.title, song.subtitle ?? "", song.artist, ...song.tags].join(" "), song.tags),
    );
  }, [songs, songQuery]);
  const results = useMemo(() => {
    const matches = createLibrarySearch(query);
    return query.trim()
      ? [
          ...songs
            .filter((song) =>
              matches([song.title, song.subtitle ?? "", song.artist, ...song.tags].join(" "), song.tags),
            )
            .map((song) => ({
              id: song.id,
              label: song.title,
              detail: [
                song.key ? `Key ${song.key}` : "",
                song.tempo ? `${song.tempo} BPM` : "",
                song.subtitle,
                song.artist,
                ...song.tags.map((tag) => `#${tag.replace(/^#+/, "")}`),
              ]
                .filter(Boolean)
                .join(" · "),
              type: "Song" as const,
              setCount: songSetCounts.get(song.id) ?? 0,
              url: `/song/${song.id}`,
            })),
          ...lists
            .filter((list) =>
              matches(
                [list.name, list.date ?? "", list.description ?? "", ...(list.tags ?? [])].join(" "),
                list.tags ?? [],
                list.songIds,
              ),
            )
            .map((list) => ({
              id: list.id,
              label: list.name,
              detail: [list.date, list.description, ...(list.tags ?? []).map((tag) => `#${tag.replace(/^#+/, "")}`)]
                .filter(Boolean)
                .join(" · "),
              type: "Setlist" as const,
              url: `/setlist/${list.id}`,
            })),
        ]
      : [];
  }, [query, songs, lists, songSetCounts]);
  return (
    <>
      {!performance && (
        <header className="workspace-topbar">
          {sidebarAvailable && (
            <button
              type="button"
              aria-label="Toggle sidebar"
              aria-controls="library-sidebar"
              aria-expanded={sidebarVisible}
              onClick={() => {
                const value = !open;
                setOpen(value);
                if (!isOverlaySidebar()) remember("sidebar-open", String(value));
              }}
            >
              ☰
            </button>
          )}
          <Link to="/" className="workspace-brand home-page__title">
            <svg
              className="workspace-brand__mark"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
            <span>Gig-Dex</span>
          </Link>
          <nav aria-label="Main navigation">
            <Link to="/" aria-current={songsPage ? "page" : undefined}>
              <ActionIcon name="songs" />
              Songs
            </Link>
            <Link to="/setlists" aria-current={setlistsPage ? "page" : undefined}>
              <ActionIcon name="setlists" />
              Setlists
            </Link>
            <NavLink to={pwaIssue ? "/settings?section=offline" : "/settings"}>
              <ActionIcon name="settings" />
              Settings
              {pwaIssue && (
                <span className="workspace-sync-alert" title="Offline app needs attention">
                  !
                </span>
              )}
            </NavLink>
          </nav>
          <Link
            to="/settings?section=sync"
            onClick={(event) => {
              const paused = syncHosts.find(({ provider }) => provider.needsPermission?.());
              if (!paused || syncRunning) return;
              // One tap resumes folder sync: ask for access within this click, then sync.
              event.preventDefault();
              void paused.provider
                .authenticate()
                .then(() => paused.manager.sync())
                .catch(() => navigate("/settings?section=sync"));
            }}
            className="workspace-sync-link"
            data-syncing={syncRunning}
            data-needs-attention={syncNeedsAttention}
            data-configured={syncConfigured}
            aria-label={
              syncRunning
                ? "Syncing library — open sync settings"
                : folderPaused
                  ? "Folder sync paused — allow folder access"
                  : syncNeedsAttention
                    ? "Sync needs attention — open sync settings"
                    : syncConfigured
                      ? "Sync settings"
                      : "Sync settings — no sync connected"
            }
            title={
              syncRunning
                ? syncProgress || "Syncing library"
                : folderPaused
                  ? "Folder sync paused. Select to allow access to the folder again."
                  : syncNeedsAttention
                    ? "Sync needs attention"
                    : syncConfigured
                      ? "Sync settings"
                      : "No sync connected"
            }
          >
            <ActionIcon name="sync" />
            {syncNeedsAttention && (
              <span className="workspace-sync-alert" aria-hidden="true">
                !
              </span>
            )}
          </Link>
          <PwaStatus />
          <button
            className="workspace-search-button"
            type="button"
            aria-label="Search songs & setlists"
            aria-haspopup="dialog"
            aria-controls="library-search"
            aria-expanded={searchOpen}
            title="Search songs & setlists (Ctrl+K / ⌘K)"
            onClick={openLibrarySearch}
          >
            <ActionIcon name="search" />
            <span className="workspace-search-button__label">Search</span>
            <kbd>{searchShortcut}</kbd>
          </button>
        </header>
      )}
      <div
        className="workspace-body"
        data-sidebar={sidebarVisible}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        {sidebarVisible && (
          <>
            <button
              className="workspace-backdrop"
              type="button"
              aria-label="Close sidebar"
              onClick={() => setOpen(false)}
            />
            <aside id="library-sidebar" className="library-sidebar" aria-label="Library sidebar">
              {setlistsPage ? (
                <div className="library-sidebar__slot" ref={setSidebarHost} />
              ) : (
                <>
                  {(error || libraryError) && (
                    <p role="alert">
                      {error || libraryError}{" "}
                      <button type="button" onClick={refresh}>
                        Retry
                      </button>
                    </p>
                  )}
                  <section className="library-sidebar__section" data-expanded={songsExpanded}>
                    <div className="library-sidebar__heading-row">
                      <button
                        className="library-sidebar__heading"
                        type="button"
                        aria-expanded={songsExpanded}
                        aria-controls="sidebar-songs"
                        onClick={() => {
                          setSongsExpanded(!songsExpanded);
                          remember("sidebar-songs", String(!songsExpanded));
                        }}
                      >
                        Songs{" "}
                        <span>
                          {songs.length} {songsExpanded ? "▾" : "▸"}
                        </span>
                      </button>
                      <Link to="/song/new" className="library-sidebar__add" aria-label="Add song" title="Add song">
                        +
                      </Link>
                    </div>
                    {songsExpanded && (
                      <div id="sidebar-songs" className="library-sidebar__panel">
                        <input
                          aria-label="Search sidebar songs"
                          placeholder="Title, artist, or #tag…"
                          value={songQuery}
                          onChange={(event) => setSongQuery(event.target.value)}
                        />
                        <div className="library-sidebar__links">
                          {filteredSongs.map((song) => (
                            <div key={song.id} className="library-sidebar__song-row">
                              <Link
                                to={`/song/${song.id}`}
                                draggable={!busy}
                                onDragStart={(event) => {
                                  dragged.current = { songId: song.id };
                                  writeSongDrag(event, { songId: song.id }, song.title);
                                }}
                                onDragEnd={finishDrag}
                                aria-current={
                                  activeOccurrence === undefined && location.pathname === `/song/${song.id}`
                                    ? "page"
                                    : undefined
                                }
                              >
                                <strong>{song.title}</strong>
                                {(song.subtitle || song.artist || song.key) && (
                                  <small className="library-sidebar__song-meta">
                                    <span>{[song.subtitle, song.artist].filter(Boolean).join(" · ")}</span>
                                    {song.key && <span className="library-sidebar__key">{song.key}</span>}
                                  </small>
                                )}
                              </Link>
                            </div>
                          ))}
                          {!filteredSongs.length && <p>{songs.length ? "No matching songs" : "No songs yet"}</p>}
                        </div>
                      </div>
                    )}
                  </section>
                  <section className="library-sidebar__section" data-expanded={listsExpanded}>
                    <button
                      className="library-sidebar__heading"
                      type="button"
                      aria-expanded={listsExpanded}
                      aria-controls="sidebar-setlist"
                      ref={setlistHeading}
                      onClick={() => {
                        setListsExpanded(!listsExpanded);
                        remember("sidebar-setlist", String(!listsExpanded));
                      }}
                    >
                      <span title={current?.name}>Setlist: {current?.name ?? "None selected"}</span>{" "}
                      <span>{listsExpanded ? "▾" : "▸"}</span>
                    </button>
                    {listsExpanded && (
                      // biome-ignore lint/a11y/noStaticElementInteractions: Adding is available through Add to Set; Alt+arrows reorder entries.
                      <div
                        id="sidebar-setlist"
                        ref={setlistPanel}
                        className="library-sidebar__panel"
                        data-drop-end={dropSlot === current?.songIds.length}
                        onDragOver={(event) => {
                          if (
                            (!dragged.current && !event.dataTransfer.types.includes(songDragType)) ||
                            !current ||
                            busy
                          )
                            return;
                          event.preventDefault();
                          setDropSlot(current.songIds.length);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (current) drop(current.songIds.length, readSongDrag(event));
                        }}
                      >
                        {current ? (
                          <div className="library-sidebar__links">
                            {current.songIds.map((id, index) => (
                              // biome-ignore lint/a11y/noStaticElementInteractions: Alt+arrows reorder entries with the keyboard.
                              <div
                                // Rows represent ordered occurrences.
                                key={`${id}:${index}`}
                                data-drop-before={dropSlot === index}
                                data-drop-after={index === current.songIds.length - 1 && dropSlot === index + 1}
                                onDragOver={(event) => {
                                  if ((!dragged.current && !event.dataTransfer.types.includes(songDragType)) || busy)
                                    return;
                                  event.preventDefault();
                                  event.stopPropagation();
                                  const box = event.currentTarget.getBoundingClientRect();
                                  setDropSlot(index + (event.clientY > box.y + box.height / 2 ? 1 : 0));
                                }}
                                onDrop={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  drop(dropSlot ?? index, readSongDrag(event));
                                }}
                                className="library-sidebar__song-row"
                              >
                                <Link
                                  to={`/song/${id}?setlist=${current.id}&occurrence=${index}`}
                                  aria-current={activeOccurrence === index ? "page" : undefined}
                                  draggable={!busy}
                                  onDragStart={(event) => {
                                    const source = {
                                      songId: id,
                                      index,
                                      listId: current.id,
                                      entriesVersion: setlistEntriesVersion(current),
                                    };
                                    dragged.current = source;
                                    writeSongDrag(event, source, songMap.get(id)?.title ?? "Song");
                                  }}
                                  onDragEnd={finishDrag}
                                  title="Drag to reorder; Alt+Up/Down moves, Alt+Delete removes this entry"
                                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+Delete"
                                  onKeyDown={(event) => {
                                    if (!event.altKey) return;
                                    const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                                    if (!delta && event.key !== "Delete") return;
                                    event.preventDefault();
                                    const next = index + delta;
                                    if (busy || next < 0 || next >= current.songIds.length) return;
                                    focusAfterEdit.current = { source: event.currentTarget, index: next };
                                    if (delta) void changeSetlist(undefined, index, next);
                                    else void changeSetlist(undefined, undefined, undefined, index);
                                  }}
                                >
                                  <strong>
                                    {index + 1}. {songMap.get(id)?.title ?? "Missing song"}
                                  </strong>
                                  <small>{settingLabel(songMap.get(id), current.songSettings?.[index])}</small>
                                </Link>
                              </div>
                            ))}
                            {!current.songIds.length && <p>Drag songs here or use + Setlist.</p>}
                            <div
                              className="library-sidebar__drop-end"
                              data-active={dropSlot === current.songIds.length}
                            >
                              Drop here to append
                            </div>
                            {/* biome-ignore lint/a11y/noStaticElementInteractions: Alt+Delete on an entry provides a keyboard alternative. */}
                            <div
                              className="library-sidebar__drop-remove"
                              data-active={dropSlot === -1}
                              onDragOver={(event) => {
                                if ((!dragged.current && !event.dataTransfer.types.includes(songDragType)) || busy)
                                  return;
                                event.preventDefault();
                                event.stopPropagation();
                                setDropSlot(-1);
                              }}
                              onDrop={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                const source = readSongDrag(event);
                                finishDrag();
                                if (
                                  source?.listId === current.id &&
                                  source.index !== undefined &&
                                  current.songIds[source.index] === source.songId
                                ) {
                                  if (source.entriesVersion !== setlistEntriesVersion(current)) {
                                    setError(
                                      "The setlist songs changed elsewhere. Review the current order before trying again.",
                                    );
                                    return;
                                  }
                                  void changeSetlist(undefined, undefined, undefined, source.index);
                                }
                              }}
                            >
                              Drop here to remove
                            </div>
                          </div>
                        ) : (
                          <Link to="/setlists" className="library-sidebar__action">
                            Select a setlist
                          </Link>
                        )}
                      </div>
                    )}
                  </section>
                </>
              )}
            </aside>
            {/* biome-ignore lint/a11y/useSemanticElements: Pointer and keyboard resize handle. */}
            <div
              className="workspace-sidebar-resize"
              role="separator"
              aria-label="Resize sidebar"
              aria-orientation="vertical"
              aria-controls="library-sidebar"
              aria-valuemin={200}
              aria-valuemax={480}
              aria-valuenow={sidebarWidth}
              tabIndex={0}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                resizing.current = { x: event.clientX, width: sidebarWidth };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (resizing.current) resizeSidebar(resizing.current.width + event.clientX - resizing.current.x);
              }}
              onLostPointerCapture={() => {
                resizing.current = null;
                remember("sidebar-width", String(widthRef.current));
              }}
              onKeyDown={(event) => {
                const next =
                  event.key === "ArrowLeft"
                    ? sidebarWidth - 10
                    : event.key === "ArrowRight"
                      ? sidebarWidth + 10
                      : event.key === "Home"
                        ? 200
                        : event.key === "End"
                          ? 480
                          : undefined;
                if (next === undefined) return;
                event.preventDefault();
                resizeSidebar(next);
                remember("sidebar-width", String(widthRef.current));
              }}
            />
          </>
        )}
        <div className="app-route">
          <Suspense
            fallback={
              <div className="app-loading">
                <output>Loading…</output>
              </div>
            }
          >
            <Outlet context={workspaceContext} />
          </Suspense>
        </div>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Native dialog Escape and the close button provide keyboard dismissal. */}
      <dialog
        id="library-search"
        ref={dialog}
        closedby="any"
        className="workspace-search"
        aria-label="Search library"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            setSearchOpen(false);
        }}
        onCancel={(event) => {
          event.preventDefault();
          setSearchOpen(false);
        }}
      >
        <header>
          <h2>Search library</h2>
          <button type="button" aria-label="Close search" onClick={() => setSearchOpen(false)}>
            ×
          </button>
        </header>
        <input
          ref={search}
          aria-label="Search songs and setlists"
          placeholder="Title, artist, or #tag…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const links = dialog.current?.querySelectorAll<HTMLAnchorElement>(".workspace-search__results a");
              links?.[event.key === "ArrowDown" ? 0 : links.length - 1]?.focus();
            }
            if (event.key === "Enter" && results[0]) {
              setSearchOpen(false);
              navigate(results[0].url);
            }
          }}
        />
        <output>
          {query.trim() ? `${results.length} results` : "Search songs and setlists by title, artist, date or tags"}
        </output>
        <div className="workspace-search__results">
          {results.map((result, index) => (
            <Link
              key={`${result.type}:${result.id}`}
              to={result.url}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const next = index + (event.key === "ArrowDown" ? 1 : -1);
                if (next < 0) search.current?.focus();
                else
                  dialog.current
                    ?.querySelectorAll<HTMLAnchorElement>(".workspace-search__results a")
                    [Math.min(next, results.length - 1)]?.focus();
              }}
              onClick={() => setSearchOpen(false)}
            >
              <span className="workspace-search__type" data-type={result.type}>
                {result.type}
              </span>
              <span>
                <strong>
                  <HighlightedText text={result.label} query={query} />
                </strong>
                <small>
                  <HighlightedText text={result.detail} query={query} />
                </small>
              </span>
              {result.type === "Song" && (
                <span className="workspace-search__set-count">
                  In {result.setCount} {result.setCount === 1 ? "setlist" : "setlists"}
                </span>
              )}
            </Link>
          ))}
          {!!query.trim() && !results.length && <p>No matches. Try another title or tag.</p>}
        </div>
      </dialog>
    </>
  );
}
