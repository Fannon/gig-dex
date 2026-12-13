import {
  type MutableRefObject,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import { useSongReading } from "../hooks/useSongReading";
import { parseChordPro, transposeChordPro } from "../utils/chordEngine";
import { MANUAL_FONT_LIMIT, savedMaximumFontSize, savedMinimumFontSize } from "../utils/readingFont";
import { readingHtml } from "../utils/readingLayout";
import { savedReadingTheme } from "../utils/readingTheme";
import { createSongFitChecker, findSongLayout } from "../utils/songLayout";
import { ActionIcon } from "./ActionIcon";
import "./SongView.scss";

export interface SongViewHandle {
  /** Turn page or scroll inside the song; returns false if already at the boundary. */
  stepPage: (delta: -1 | 1) => boolean;
}

interface SongViewProps {
  transposeValue?: number;
  onTransposeChange?: (value: number) => void;
  viewRef?: MutableRefObject<SongViewHandle | null>;
  content: string;
  fitToScreen?: boolean;
  onKeyChange?: (key: string | null) => void;
  readingKey?: string;
  paginated?: boolean;
  hideControls?: boolean;
  headerControls?: HTMLElement | null;
  extraControls?: ReactNode;
}

export const SongView = ({
  transposeValue,
  onTransposeChange,
  viewRef,
  content,
  fitToScreen = true,
  onKeyChange,
  readingKey,
  paginated = false,
  hideControls = false,
  headerControls,
  extraControls,
}: SongViewProps) => {
  const [readingTheme, setReadingTheme] = useState(savedReadingTheme);
  useEffect(() => {
    const update = () => setReadingTheme(savedReadingTheme());
    window.addEventListener("reading-theme-changed", update);
    return () => window.removeEventListener("reading-theme-changed", update);
  }, []);
  const [localTranspose, setLocalTranspose] = useState(0);
  const transpose = transposeValue ?? localTranspose;
  const [savedTranspose, setSavedTranspose] = useState(0);
  useEffect(() => {
    if (transpose !== 0) setSavedTranspose(transpose);
  }, [transpose]);
  const setTranspose = (value: number) => {
    setLocalTranspose(value);
    onTransposeChange?.(value);
  };
  const toggleTransposeBypass = () => {
    if (transpose !== 0) {
      setSavedTranspose(transpose);
      setTranspose(0);
    } else if (savedTranspose !== 0) {
      setTranspose(savedTranspose);
    }
  };
  const [fontSize, setFontSize] = useState(fitToScreen ? 16 : 18);
  const [autoSize, setAutoSize] = useState(fitToScreen);
  const [minimumFontSize, setMinimumFontSize] = useState(savedMinimumFontSize);
  const [maximumFontSize, setMaximumFontSize] = useState(savedMaximumFontSize);
  useEffect(() => {
    const update = () => {
      setMinimumFontSize(savedMinimumFontSize());
      setMaximumFontSize(savedMaximumFontSize());
    };
    window.addEventListener("reading-font-changed", update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener("reading-font-changed", update);
      window.removeEventListener("storage", update);
    };
  }, []);
  const [{ chordMode, maxColumns: columnLimit, wrapLines }] = useReadingPreferences();
  const [showChords, setShowChords] = useState(true);
  const [autoScroll, setAutoScroll] = useState(false);
  const [scrollSpeed, setScrollSpeed] = useState<1 | 2 | 3>(2);
  const [displayOpen, setDisplayOpen] = useState(false);
  const displayId = useId();
  const displayButton = useRef<HTMLButtonElement>(null);
  const displayPanel = useRef<HTMLElement>(null);
  const compactControls = headerControls !== undefined;
  const closeDisplay = () => {
    setDisplayOpen(false);
    displayButton.current?.focus();
  };
  useEffect(() => {
    if (!compactControls || !displayOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof Node)) return;
      if (!displayPanel.current?.contains(event.target) && event.target !== displayButton.current) return;
      event.stopPropagation();
      setDisplayOpen(false);
      displayButton.current?.focus();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [compactControls, displayOpen]);
  const wrapperRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastFit = useRef<{ key: string; html: string } | null>(null);
  const fontEpoch = useRef(0);
  const [layout, setLayout] = useState({ columns: 1, fits: fitToScreen });
  const [measuring, setMeasuring] = useState(fitToScreen);
  const reading = useSongReading(
    wrapperRef,
    contentRef,
    readingKey,
    content,
    `${readingTheme}:${fontSize}:${layout.fits}:${layout.columns}:${wrapLines}:${showChords}:${transpose}:${chordMode}:${hideControls}:${paginated}:${displayOpen}`,
    paginated,
  );

  const parsed = useMemo(() => {
    try {
      const transposedContent = transpose === 0 ? content : transposeChordPro(content, transpose);
      return {
        ...parseChordPro(transposedContent, { mode: chordMode }),
        transposedContent,
        error: null,
      };
    } catch {
      return {
        title: null,
        artist: null,
        key: null,
        tempo: null,
        html: "",
        transposedContent: content,
        error: "This song contains invalid ChordPro. Edit it to fix its formatting.",
      };
    }
  }, [content, transpose, chordMode]);
  const flowHtml = useMemo(
    () => (!layout.fits && wrapLines ? readingHtml(parsed.html) : parsed.html),
    [layout.fits, wrapLines, parsed.html],
  );

  useEffect(() => {
    if (!autoScroll || layout.fits || paginated) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    let raf = 0;
    let last = performance.now();
    let remainder = 0;
    const pxPerSec = scrollSpeed === 1 ? 20 : scrollSpeed === 2 ? 36 : 56;
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (wrapper.scrollTop + wrapper.clientHeight >= wrapper.scrollHeight - 2) {
        setAutoScroll(false);
        return;
      }
      remainder += pxPerSec * dt;
      const whole = Math.floor(remainder);
      if (whole >= 1) {
        wrapper.scrollTop += whole;
        remainder -= whole;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoScroll, scrollSpeed, layout.fits, paginated]);

  // Reset auto-scroll when the song changes or switches to fit/paginated mode.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Song/mode resets auto-scroll.
  useEffect(() => {
    setAutoScroll(false);
  }, [content, paginated, layout.fits]);

  const latestReading = useRef(reading);
  latestReading.current = reading;
  useEffect(() => {
    if (!viewRef) return;
    viewRef.current = {
      stepPage: (delta) => {
        if (paginated) {
          const current = latestReading.current;
          const next = current.page + delta;
          if (next < 0 || next >= current.pages.length) return false;
          current.turn(delta);
          return true;
        }
        const wrapper = wrapperRef.current;
        if (!wrapper || layout.fits) return false;
        const maxScroll = wrapper.scrollHeight - wrapper.clientHeight;
        if (maxScroll <= 4) return false;
        if (delta > 0 && wrapper.scrollTop >= maxScroll - 4) return false;
        if (delta < 0 && wrapper.scrollTop <= 4) return false;
        const step = Math.max(120, Math.round(wrapper.clientHeight * 0.78));
        wrapper.scrollTop = Math.max(0, Math.min(maxScroll, wrapper.scrollTop + delta * step));
        return true;
      },
    };
    return () => {
      viewRef.current = null;
    };
  }, [viewRef, paginated, layout.fits]);

  useEffect(() => {
    onKeyChange?.(parsed.key);
  }, [onKeyChange, parsed.key]);

  // Measure the real chord/lyric tables at each candidate size and column count.
  // Refit before paint, on container changes, and after fonts finish loading.
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const contentEl = contentRef.current;
    if (!wrapper || !contentEl) return;
    if (!fitToScreen) {
      contentEl.style.fontSize = `${fontSize}px`;
      contentEl.style.columnCount = "1";
      contentEl.style.height = "auto";
      setLayout((previous) => (previous.fits ? { columns: 1, fits: false } : previous));
      setMeasuring(false);
      return;
    }
    let frame = 0;
    let disposed = false;
    const measure = () => {
      if (disposed || !wrapper.clientWidth || !wrapper.clientHeight) return;
      const key = [
        wrapper.clientWidth,
        wrapper.clientHeight,
        displayOpen,
        autoSize ? "auto" : fontSize,
        minimumFontSize,
        maximumFontSize,
        columnLimit,
        showChords,
        wrapLines,
        fontEpoch.current,
      ].join(":");
      if (lastFit.current?.key === key && lastFit.current.html === parsed.html) return;
      lastFit.current = { key, html: parsed.html };
      const started = performance.now();
      let candidates = 0;
      contentEl.classList.remove("song-view__content--reading");
      if (contentEl.querySelector(".reading-line")) contentEl.innerHTML = parsed.html;
      contentEl.style.height = "100%";
      const fits = createSongFitChecker(contentEl);
      const maxColumns = Math.max(1, Math.min(columnLimit || 6, Math.floor(wrapper.clientWidth / 160)));
      const result = parsed.error
        ? { fontSize: autoSize ? Math.max(18, minimumFontSize) : fontSize, columns: 1, fits: false }
        : findSongLayout(
            maxColumns,
            (size, columns) => {
              candidates++;
              contentEl.style.fontSize = `${size}px`;
              contentEl.style.columnCount = String(columns);
              return fits();
            },
            autoSize ? undefined : fontSize,
            minimumFontSize,
            maximumFontSize,
          );
      contentEl.style.fontSize = `${result.fontSize}px`;
      contentEl.style.columnCount = String(result.columns);
      contentEl.style.height = result.fits ? "100%" : "auto";
      if (!result.fits && wrapLines && !parsed.error) {
        contentEl.innerHTML = readingHtml(parsed.html);
        contentEl.classList.add("song-view__content--reading");
      }
      setLayout((previous) =>
        previous.columns === result.columns && previous.fits === result.fits
          ? previous
          : { columns: result.columns, fits: result.fits },
      );
      if (autoSize) setFontSize(result.fontSize);
      contentEl.dataset.fitMs = (performance.now() - started).toFixed(2);
      contentEl.dataset.fitCandidates = String(candidates);
      contentEl.dataset.fitRuns = String(Number(contentEl.dataset.fitRuns ?? 0) + 1);
      setMeasuring(false);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(wrapper);
    const fontsWereLoading = document.fonts.status === "loading";
    const fontsLoaded = () => {
      fontEpoch.current++;
      schedule();
    };
    void document.fonts.ready.then(() => {
      if (fontsWereLoading) fontsLoaded();
      else schedule();
    });
    document.fonts.addEventListener("loadingdone", fontsLoaded);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", fontsLoaded);
    };
  }, [
    fitToScreen,
    autoSize,
    fontSize,
    minimumFontSize,
    maximumFontSize,
    columnLimit,
    parsed.html,
    parsed.error,
    showChords,
    wrapLines,
    displayOpen,
  ]);

  const handleTranspose = (delta: number) => {
    let next = transpose + delta;
    if (next > 11) next -= 12;
    if (next < -11) next += 12;
    setTranspose(next);
  };

  const handleFontSize = (delta: number) => {
    setAutoSize(false);
    setFontSize((prev) => Math.max(10, Math.min(MANUAL_FONT_LIMIT, prev + delta)));
  };

  const toggleAutoSize = () => {
    setAutoSize((prev) => !prev);
  };

  const contentProps = {
    className: `song-view__content ${!layout.fits && wrapLines ? "song-view__content--reading" : ""} ${!showChords ? "song-view__content--hide-chords" : ""}`,
    ref: contentRef,
    style: {
      fontSize: `${fontSize}px`,
      columnCount: layout.columns,
      height: layout.fits ? "100%" : "auto",
    },
  };

  const transposeControls = (
    <fieldset className="song-view__control-group" aria-label="Transpose">
      {!compactControls && <span className="song-view__control-label">Transpose</span>}
      <div className="song-view__buttons">
        <button
          type="button"
          onClick={() => handleTranspose(-1)}
          className="song-view__btn"
          title="Transpose down one semitone"
        >
          -1
        </button>
        <button
          type="button"
          className={`song-view__value song-view__value-btn${transpose === 0 && savedTranspose !== 0 ? " song-view__value-btn--bypassed" : ""}`}
          disabled={transpose === 0 && savedTranspose === 0}
          aria-pressed={transpose !== 0}
          aria-label={
            transpose !== 0
              ? `Bypass transpose ${transpose > 0 ? `+${transpose}` : transpose}`
              : savedTranspose !== 0
                ? `Restore transpose ${savedTranspose > 0 ? `+${savedTranspose}` : savedTranspose}`
                : "Transpose 0"
          }
          title={
            transpose !== 0
              ? `Click to bypass transpose (${transpose > 0 ? `+${transpose}` : transpose} → 0)`
              : savedTranspose !== 0
                ? `Click to restore transpose (${savedTranspose > 0 ? `+${savedTranspose}` : savedTranspose})`
                : "Transpose offset"
          }
          onClick={toggleTransposeBypass}
        >
          {transpose > 0 ? `+${transpose}` : transpose}
        </button>
        <button
          type="button"
          onClick={() => handleTranspose(1)}
          className="song-view__btn"
          title="Transpose up one semitone"
        >
          +1
        </button>
      </div>
    </fieldset>
  );

  return (
    <div className="song-view" data-layout={measuring ? "measuring" : layout.fits ? "fit" : "scroll"}>
      {!hideControls &&
        headerControls &&
        createPortal(
          <>
            {transposeControls}
            <button
              ref={displayButton}
              type="button"
              className={`song-page__btn song-page__btn--secondary ${displayOpen ? "song-view__btn--active" : ""}`}
              aria-label="Display options"
              title="Display options"
              aria-expanded={displayOpen}
              aria-controls={displayId}
              onClick={() => setDisplayOpen((open) => !open)}
            >
              <ActionIcon name="display" />
            </button>
          </>,
          headerControls,
        )}
      {!hideControls && (
        <section
          className="song-view__controls"
          id={displayId}
          ref={displayPanel}
          aria-label="Song display options"
          hidden={compactControls && !displayOpen}
        >
          {!compactControls && transposeControls}

          <fieldset className="song-view__control-group" aria-label="Font size">
            <span className="song-view__control-label">Font size</span>
            <div className="song-view__buttons">
              <button
                type="button"
                onClick={() => handleFontSize(-2)}
                className="song-view__btn"
                title="Decrease font size"
              >
                A-
              </button>
              <span className="song-view__value">{fontSize}px</span>
              <button
                type="button"
                onClick={() => handleFontSize(2)}
                className="song-view__btn"
                title="Increase font size"
              >
                A+
              </button>
            </div>
            {fitToScreen && (
              <button
                type="button"
                onClick={toggleAutoSize}
                className={`song-view__btn song-view__btn--auto ${autoSize ? "song-view__btn--active" : ""}`}
                title="Auto-fit text to screen"
                aria-pressed={autoSize}
              >
                Auto
              </button>
            )}
          </fieldset>

          <div className="song-view__control-group">
            <label className="song-view__toggle">
              <input type="checkbox" checked={showChords} onChange={(e) => setShowChords(e.target.checked)} />
              <span className="song-view__toggle-slider"></span>
              <span className="song-view__control-label">Chords</span>
            </label>
          </div>
          {!layout.fits && !paginated && (
            <fieldset className="song-view__control-group" aria-label="Auto-scroll">
              <span className="song-view__control-label">Scroll</span>
              <div className="song-view__buttons">
                <button
                  type="button"
                  className={`song-view__btn ${autoScroll ? "song-view__btn--active" : ""}`}
                  aria-pressed={autoScroll}
                  title={autoScroll ? "Pause auto-scroll" : "Start hands-free auto-scroll"}
                  onClick={() => setAutoScroll((prev) => !prev)}
                >
                  {autoScroll ? "Pause" : "Auto-scroll"}
                </button>
                <select
                  aria-label="Auto-scroll speed"
                  className="song-view__select"
                  value={scrollSpeed}
                  onChange={(e) => setScrollSpeed(Number(e.target.value) as 1 | 2 | 3)}
                >
                  <option value={1}>Slow</option>
                  <option value={2}>Medium</option>
                  <option value={3}>Fast</option>
                </select>
              </div>
            </fieldset>
          )}
          {extraControls}
          {compactControls && (
            <button
              type="button"
              className="song-view__btn song-view__close"
              aria-label="Close display options"
              title="Close display options"
              onClick={closeDisplay}
            >
              <ActionIcon name="cancel" />
            </button>
          )}
        </section>
      )}

      <section
        className={`song-view__wrapper ${!layout.fits ? "song-view__wrapper--scroll" : ""}`}
        ref={wrapperRef}
        tabIndex={layout.fits ? undefined : 0}
        aria-label="Song lyrics and chords"
      >
        {parsed.error ? (
          <div {...contentProps}>
            <p className="song-view__error" role="alert">
              {parsed.error}
            </p>
            <pre className="song-view__raw">{content}</pre>
          </div>
        ) : (
          <div
            {...contentProps}
            // Sanitized HTML from chord engine
            dangerouslySetInnerHTML={{ __html: !layout.fits && wrapLines ? flowHtml : parsed.html }}
          />
        )}
      </section>
      {paginated && (
        <nav className="song-view__pagination" aria-label="Song pages">
          <button type="button" disabled={reading.page === 0} onClick={() => reading.turn(-1)}>
            Previous page
          </button>
          <output>
            Page {reading.page + 1} / {reading.pages.length}
          </output>
          <button type="button" disabled={reading.page >= reading.pages.length - 1} onClick={() => reading.turn(1)}>
            Next page
          </button>
        </nav>
      )}
    </div>
  );
};
