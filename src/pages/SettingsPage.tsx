import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CloudSync } from "../components/CloudSync";
import { DataManagement } from "../components/DataManagement";
import { PwaSettings } from "../components/PwaSettings";
import { useReadingPreferences } from "../hooks/useReadingPreferences";
import {
  type PedalPreset,
  type PerformanceReadingMode,
  savedKeepScreenAwake,
  savedPedalPreset,
  savedPerformanceMode,
  saveKeepScreenAwake,
  savePedalPreset,
  savePerformanceMode,
} from "../utils/performanceSettings";
import {
  applyMaximumFontSize,
  applyMinimumFontSize,
  maximumFontSizes,
  minimumFontSizes,
  savedMaximumFontSize,
  savedMinimumFontSize,
} from "../utils/readingFont";
import { columnLimits } from "../utils/readingPreferences";
import { applyReadingTheme, type ReadingTheme, savedReadingTheme } from "../utils/readingTheme";
import "./SettingsPage.scss";

export const SettingsPage = () => {
  const [minimumFontSize, setMinimumFontSize] = useState(savedMinimumFontSize);
  const [maximumFontSize, setMaximumFontSize] = useState(savedMaximumFontSize);
  const [readingTheme, setReadingTheme] = useState(savedReadingTheme);
  const [reading, setReading] = useReadingPreferences();
  const [performanceMode, setPerformanceMode] = useState(savedPerformanceMode);
  const [pedalPreset, setPedalPreset] = useState(savedPedalPreset);
  const [keepAwake, setKeepAwake] = useState(savedKeepScreenAwake);
  const [pedalTest, setPedalTest] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const sections = ["appearance", "library", "sync", "offline", "about"] as const;
  type Section = (typeof sections)[number];
  const requested = searchParams.get("section");
  const active: Section = sections.find((section) => section === requested) ?? "appearance";
  const select = (section: Section) => {
    setSearchParams(section === "appearance" ? {} : { section });
  };

  return (
    <div className="settings-page">
      <main className="settings-page__content">
        <h1>Settings</h1>
        <nav className="settings-page__tabs" aria-label="Settings sections">
          {sections.map((section) => (
            <button
              key={section}
              type="button"
              aria-current={active === section ? "page" : undefined}
              onClick={() => select(section)}
            >
              {section[0].toUpperCase() + section.slice(1)}
            </button>
          ))}
        </nav>
        <div hidden={active !== "appearance"}>
          <p className="settings-page__intro">Changes are saved automatically on this device.</p>
          <section className="settings-page__section settings-page__appearance settings-page__card">
            <h2>Appearance</h2>
            <label>
              Theme{" "}
              <select
                aria-label="Theme"
                value={readingTheme}
                onChange={(event) => {
                  const theme = event.target.value as ReadingTheme;
                  setReadingTheme(theme);
                  applyReadingTheme(theme);
                }}
              >
                <option value="black">Pure black</option>
                <option value="violet">Soft dark (low glare)</option>
                <option value="light">Light</option>
              </select>
            </label>
          </section>
          <section className="settings-page__section settings-page__appearance settings-page__card">
            <h2>Song reading</h2>
            <label>
              Notation
              <select
                aria-label="Notation"
                value={reading.chordMode}
                onChange={(event) =>
                  setReading({ ...reading, chordMode: event.target.value as typeof reading.chordMode })
                }
              >
                <option value="standard">Standard (C, Am)</option>
                <option value="german">German (H = B, B = Bb)</option>
                <option value="nashville">Nashville (1–7)</option>
                <option value="roman">Roman (I–VII)</option>
              </select>
            </label>
            <label>
              Minimum font
              <select
                aria-label="Minimum font"
                value={minimumFontSize}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setMinimumFontSize(value);
                  applyMinimumFontSize(value);
                }}
              >
                {minimumFontSizes.map((size) => (
                  <option key={size} value={size} disabled={size > maximumFontSize}>
                    {size}px
                  </option>
                ))}
              </select>
            </label>
            <label>
              Maximum font
              <select
                aria-label="Maximum font"
                value={maximumFontSize}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setMaximumFontSize(value);
                  applyMaximumFontSize(value);
                }}
              >
                {maximumFontSizes.map((size) => (
                  <option key={size} value={size} disabled={size < minimumFontSize}>
                    {size}px{size === 36 ? " (default)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Columns
              <select
                aria-label="Columns"
                value={reading.maxColumns}
                onChange={(event) => setReading({ ...reading, maxColumns: Number(event.target.value) })}
              >
                {columnLimits.map((limit) => (
                  <option key={limit} value={limit}>
                    {limit === 0 ? "Automatic" : limit === 1 ? "Single column" : `Up to ${limit} columns`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Wrap lines
              <input
                type="checkbox"
                checked={reading.wrapLines}
                onChange={(event) => setReading({ ...reading, wrapLines: event.target.checked })}
              />
            </label>
            <p className="settings-page__hint">
              Applies to all songs on this device, including setlist previews and performance. German changes how
              standard chords are shown. Number notation needs a song key. Auto-fit picks the largest size between the
              minimum and maximum font that fits, using up to your column limit. Songs that cannot fit scroll in one
              column; wrapping keeps wide lyrics readable.
            </p>
          </section>
          <section className="settings-page__section settings-page__appearance settings-page__card">
            <h2>Performance &amp; stage</h2>
            <label>
              Reading mode
              <select
                aria-label="Reading mode"
                value={performanceMode}
                onChange={(event) => {
                  const value = event.target.value as PerformanceReadingMode;
                  setPerformanceMode(value);
                  savePerformanceMode(value);
                }}
              >
                <option value="auto">Fit screen</option>
                <option value="scroll">Continuous scroll</option>
                <option value="pages">Turn pages</option>
              </select>
            </label>
            <label>
              Foot pedal
              <select
                aria-label="Foot pedal preset"
                value={pedalPreset}
                onChange={(event) => {
                  const value = event.target.value as PedalPreset;
                  setPedalPreset(value);
                  savePedalPreset(value);
                }}
              >
                <option value="standard">PageUp / PageDown (pages &amp; songs)</option>
                <option value="songs">PageUp / PageDown (songs only)</option>
                <option value="single">Space / Backspace (single pedal)</option>
              </select>
            </label>
            <div className="settings-page__pedal-row">
              <span>Test pedal</span>
              <button
                type="button"
                className="settings-page__pedal-test"
                onKeyDown={(event) => {
                  if (
                    [
                      "PageDown",
                      "PageUp",
                      " ",
                      "Backspace",
                      "ArrowRight",
                      "ArrowLeft",
                      "ArrowDown",
                      "ArrowUp",
                    ].includes(event.key)
                  ) {
                    event.preventDefault();
                    const action =
                      event.key === "PageDown"
                        ? pedalPreset === "songs"
                          ? "Next song"
                          : "Next (Page/Song)"
                        : event.key === "PageUp"
                          ? pedalPreset === "songs"
                            ? "Previous song"
                            : "Prev (Page/Song)"
                          : event.key === " "
                            ? pedalPreset === "single"
                              ? "Next (Single pedal)"
                              : "Unmapped in this preset"
                            : event.key === "Backspace"
                              ? pedalPreset === "single"
                                ? "Prev (Single pedal)"
                                : "Unmapped in this preset"
                              : event.key === "ArrowRight" || event.key === "ArrowDown"
                                ? "Next song"
                                : "Previous song";
                    setPedalTest(`${event.key === " " ? "Space" : event.key} → ${action}`);
                  }
                }}
              >
                {pedalTest || "Focus here and press a pedal key…"}
              </button>
            </div>
            <label>
              Keep screen awake
              <input
                type="checkbox"
                aria-label="Keep screen awake"
                checked={keepAwake}
                onChange={(event) => {
                  setKeepAwake(event.target.checked);
                  saveKeepScreenAwake(event.target.checked);
                }}
              />
            </label>
            <p className="settings-page__hint">
              Automatically requests a screen wake lock while performing. Use Song controls in Performance mode for
              per-song Transpose and Beat division, or press J to jump by number.
            </p>
          </section>
        </div>
        <div hidden={active !== "library"}>
          <DataManagement />
        </div>
        <div hidden={active !== "sync"}>
          <div className="settings-page__sync-intro">
            <p>
              Dropbox, OneDrive, and folder sync check for changes when Gig-Dex opens and after saved edits. Use Sync
              now to check immediately.
            </p>
            <p>Recent activity shows live progress, completed changes, and errors.</p>
          </div>
          <CloudSync />
        </div>
        <div hidden={active !== "offline"}>
          <PwaSettings />
        </div>
        <div hidden={active !== "about"}>
          <section className="settings-page__section">
            <h2>About</h2>
            <div className="settings-page__about">
              <div className="settings-page__about-brand">
                <img src={`${import.meta.env.BASE_URL}pwa-192x192.png`} alt="Gig-Dex" />
                <div>
                  <h3>Gig-Dex</h3>
                  <p>Version {__APP_VERSION__}</p>
                </div>
              </div>
              <p className="settings-page__about-description">
                A personal songbook and setlist manager for musicians. Your library stays available on this device, even
                offline.
              </p>
              <div className="settings-page__about-links">
                <a href="https://github.com/Fannon/gig-dex" target="_blank" rel="noopener noreferrer">
                  Project &amp; help
                </a>
                <a href="https://www.chordpro.org/" target="_blank" rel="noopener noreferrer">
                  Learn ChordPro format
                </a>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
