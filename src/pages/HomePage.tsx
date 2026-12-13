import { useMemo, useState } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { ActionIcon } from "../components/ActionIcon";
import type { LibraryWorkspaceContext } from "../components/LibraryWorkspace";
import { displayCalendarDate } from "../utils/calendarDate";
import { createLibrarySearch, tagSearchQuery } from "../utils/librarySearch";
import "./HomePage.scss";

type SortMode = "title" | "updated" | "key" | "tempo";
type ViewMode = "cards" | "list";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const readStored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
};

const saveStored = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional preference. */
  }
};

export const HomePage = () => {
  const navigate = useNavigate();
  const {
    songs,
    libraryLoading: loading,
    libraryError,
    refreshLibrary,
    currentSetlist,
    songSetCounts,
    selectCurrentSetlist,
  } = useOutletContext<LibraryWorkspaceContext>();
  const [error, setError] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const [keyFilter, setKeyFilter] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>(() =>
    readStored("home-sort", ["title", "updated", "key", "tempo"] as const, "title"),
  );
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    readStored("home-view", ["cards", "list"] as const, "cards"),
  );
  const [showAllTags, setShowAllTags] = useState(false);

  const setQuery = (value: string) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set("q", value);
        else next.delete("q");
        return next;
      },
      { replace: true },
    );
  };

  const availableKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const song of songs) {
      const k = song.key?.trim();
      if (k) keys.add(k);
    }
    return [...keys].sort(collator.compare);
  }, [songs]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const song of songs) {
      for (const raw of song.tags) {
        const clean = raw.trim().replace(/^#+/, "");
        if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
  }, [songs]);

  const visibleSongs = useMemo(() => {
    const matches = createLibrarySearch(query);
    const filtered = songs.filter((song) => {
      if (keyFilter && song.key?.trim() !== keyFilter) return false;
      return matches([song.title, song.subtitle ?? "", song.artist, ...song.tags].join(" "), song.tags);
    });
    return [...filtered].sort((a, b) => {
      if (sortMode === "updated")
        return b.lastModified.localeCompare(a.lastModified) || collator.compare(a.title, b.title);
      if (sortMode === "key") {
        const ka = a.key?.trim() || "\uffff";
        const kb = b.key?.trim() || "\uffff";
        return collator.compare(ka, kb) || collator.compare(a.title, b.title);
      }
      if (sortMode === "tempo") {
        const ta = a.tempo ?? Number.MAX_SAFE_INTEGER;
        const tb = b.tempo ?? Number.MAX_SAFE_INTEGER;
        return ta - tb || collator.compare(a.title, b.title);
      }
      return collator.compare(a.title, b.title);
    });
  }, [songs, query, keyFilter, sortMode]);

  const hasFilters = !!(query.trim() || keyFilter);
  const displayedTags = showAllTags ? topTags : topTags.slice(0, 10);

  const addDemo = async () => {
    try {
      // Loaded on demand so the chord engine stays out of the start-up bundle.
      const { addDemoLibrary } = await import("../utils/demoSongs");
      const { songId, setlistId } = await addDemoLibrary();
      selectCurrentSetlist(setlistId);
      navigate(`/song/${songId}`);
    } catch {
      setError("Could not add the demo songs. Please try again.");
    }
  };

  return (
    <div className="home-page">
      <main className="home-page__content">
        {error && <p role="alert">{error}</p>}
        {libraryError && (
          <p role="alert">
            {libraryError}{" "}
            <button type="button" onClick={refreshLibrary}>
              Retry
            </button>
          </p>
        )}
        {loading ? (
          <output>Loading songs…</output>
        ) : songs.length ? (
          <>
            {currentSetlist && (
              <section className="home-page__active-setlist" aria-label="Active setlist">
                <div className="home-page__active-info">
                  <span className="home-page__active-kicker">Active setlist</span>
                  <strong>{currentSetlist.name}</strong>
                  <span className="home-page__active-meta">
                    {currentSetlist.songIds.length} {currentSetlist.songIds.length === 1 ? "song" : "songs"}
                    {currentSetlist.date ? ` · ${displayCalendarDate(currentSetlist.date)}` : ""}
                  </span>
                </div>
                <div className="home-page__active-actions">
                  <Link to={`/setlist/${currentSetlist.id}`} className="home-page__btn home-page__btn--secondary">
                    <ActionIcon name="setlists" />
                    Open setlist
                  </Link>
                  {currentSetlist.songIds.length > 0 && (
                    <Link
                      to={`/perform/setlist/${currentSetlist.id}`}
                      className="home-page__btn home-page__btn--primary"
                    >
                      <ActionIcon name="perform" />
                      Perform
                    </Link>
                  )}
                </div>
              </section>
            )}

            <div className="home-page__overview-header">
              <div>
                <h1>Songs</h1>
                <p>
                  {hasFilters
                    ? `Showing ${visibleSongs.length} of ${songs.length} songs`
                    : `${songs.length} ${songs.length === 1 ? "song" : "songs"} in your library`}
                </p>
              </div>
              <div className="home-page__header-actions">
                <fieldset className="home-page__view-toggle" aria-label="Library view">
                  <button
                    type="button"
                    aria-pressed={viewMode === "cards"}
                    title="Card grid view"
                    aria-label="Card view"
                    onClick={() => {
                      setViewMode("cards");
                      saveStored("home-view", "cards");
                    }}
                  >
                    <ActionIcon name="grid" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "list"}
                    title="Compact list view"
                    aria-label="List view"
                    onClick={() => {
                      setViewMode("list");
                      saveStored("home-view", "list");
                    }}
                  >
                    <ActionIcon name="list" />
                  </button>
                </fieldset>
                <Link to="/song/new" className="home-page__new-btn">
                  <ActionIcon name="add" />
                  New song
                </Link>
              </div>
            </div>

            <search className="home-page__toolbar">
              <div className="home-page__search-field">
                <label className="home-page__search-label" htmlFor="library-song-search">
                  Search your songs
                </label>
                <input
                  id="library-song-search"
                  className="home-page__search-input"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Title, artist, or #tag…"
                />
              </div>
              <div className="home-page__filters">
                {availableKeys.length > 0 && (
                  <label className="home-page__control-label">
                    <span>Key</span>
                    <select
                      aria-label="Filter by key"
                      value={keyFilter}
                      onChange={(event) => setKeyFilter(event.target.value)}
                    >
                      <option value="">All keys</option>
                      {availableKeys.map((key) => (
                        <option key={key} value={key}>
                          {key}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="home-page__control-label">
                  <span>Sort</span>
                  <select
                    aria-label="Sort songs"
                    value={sortMode}
                    onChange={(event) => {
                      const next = event.target.value as SortMode;
                      setSortMode(next);
                      saveStored("home-sort", next);
                    }}
                  >
                    <option value="title">Title (A–Z)</option>
                    <option value="updated">Recently updated</option>
                    <option value="key">Key</option>
                    <option value="tempo">Tempo (BPM)</option>
                  </select>
                </label>
                {hasFilters && (
                  <button
                    type="button"
                    className="home-page__clear-btn"
                    onClick={() => {
                      setQuery("");
                      setKeyFilter("");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </search>

            {topTags.length > 0 && (
              <div className="home-page__tag-bar">
                {displayedTags.map(([tag, count]) => {
                  const tagToken = tagSearchQuery(tag);
                  const active = query.trim().toLowerCase() === tagToken.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      className="home-page__tag-chip"
                      aria-pressed={active}
                      onClick={() => setQuery(active ? "" : tagToken)}
                    >
                      #{tag} <span className="home-page__tag-count">{count}</span>
                    </button>
                  );
                })}
                {topTags.length > 10 && (
                  <button type="button" className="home-page__tag-more" onClick={() => setShowAllTags((prev) => !prev)}>
                    {showAllTags ? "Fewer tags" : `+${topTags.length - 10} more`}
                  </button>
                )}
              </div>
            )}

            {visibleSongs.length ? (
              viewMode === "cards" ? (
                <ul className="home-page__songs">
                  {visibleSongs.map((song) => {
                    const setCount = songSetCounts.get(song.id) ?? 0;
                    const hasMeta = !!(song.key || song.tempo || song.time || setCount > 0);
                    return (
                      <li key={song.id}>
                        <Link to={`/song/${song.id}`}>
                          <strong>{song.title}</strong>
                          {song.artist && <span className="home-page__song-artist">{song.artist}</span>}
                        </Link>
                        {hasMeta && (
                          <div className="home-page__song-meta">
                            {song.key && <span className="home-page__key-chip">{song.key}</span>}
                            {(song.tempo || song.time) && (
                              <span className="home-page__meta-chip">
                                {[song.tempo ? `${song.tempo} BPM` : "", song.time].filter(Boolean).join(" · ")}
                              </span>
                            )}
                            {setCount > 0 && (
                              <span className="home-page__meta-chip">
                                {setCount} {setCount === 1 ? "set" : "sets"}
                              </span>
                            )}
                          </div>
                        )}
                        {song.tags.length > 0 && (
                          <div className="home-page__song-tags">
                            <div className="home-page__tags-list">
                              {song.tags.map((tag) => {
                                const name = tag.trim().replace(/^#+/, "");
                                return (
                                  <button
                                    type="button"
                                    key={tag}
                                    aria-label={`Filter by tag: ${name}`}
                                    title={`Filter by #${name}`}
                                    onClick={() => setQuery(tagSearchQuery(tag))}
                                  >
                                    #{name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <ul className="home-page__songs-list">
                  {visibleSongs.map((song) => {
                    const setCount = songSetCounts.get(song.id) ?? 0;
                    return (
                      <li key={song.id} className="home-page__list-row">
                        <Link
                          to={`/perform/song/${song.id}`}
                          className="home-page__list-perform"
                          aria-label={`Perform ${song.title}`}
                          title="Open in stage performance mode"
                        >
                          <ActionIcon name="perform" />
                        </Link>
                        <Link to={`/song/${song.id}`} className="home-page__list-link">
                          <span className="home-page__key-chip home-page__list-key">{song.key || "—"}</span>
                          <span className="home-page__list-title">
                            <strong>{song.title}</strong>
                            {song.artist && <small>{song.artist}</small>}
                          </span>
                          <span className="home-page__list-tempo">
                            {[song.tempo ? `${song.tempo} BPM` : "", song.time].filter(Boolean).join(" · ") || "—"}
                          </span>
                          <span className="home-page__list-sets">
                            {setCount > 0 ? `${setCount} ${setCount === 1 ? "set" : "sets"}` : ""}
                          </span>
                        </Link>
                        <div className="home-page__list-actions">
                          {song.tags.slice(0, 3).map((tag) => {
                            const name = tag.trim().replace(/^#+/, "");
                            return (
                              <button
                                type="button"
                                key={tag}
                                className="home-page__list-tag"
                                aria-label={`Filter by tag: ${name}`}
                                onClick={() => setQuery(tagSearchQuery(tag))}
                              >
                                #{name}
                              </button>
                            );
                          })}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : (
              <p className="home-page__no-results">No songs match your search.</p>
            )}
          </>
        ) : !libraryError ? (
          <div className="home-page__empty">
            <h1>No songs yet</h1>
            <p>Start with three short demo songs that show you around, or bring your own ChordPro songbook.</p>
            <button type="button" onClick={() => void addDemo()} className="home-page__demo-btn">
              Add demo songs
            </button>
            <div className="home-page__empty-links">
              <Link to="/song/new">Write a new song</Link>
              <Link to="/settings?section=library">Import ChordPro or restore backup</Link>
            </div>
          </div>
        ) : null}
      </main>
      <Link to="/song/new" className="home-page__fab" aria-label="Add song">
        +
      </Link>
    </div>
  );
};
