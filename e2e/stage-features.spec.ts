import { expect, test } from "@playwright/test";

test("read-only ChordPro capo reminder, transpose bypass, and setlist occurrence stepper on SongPage", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("./");
  const { songId, secondSongId, listId } = await page.evaluate(async (base) => {
    const db = await import(`${base}src/db.ts`);
    const songId = await db.addSong({
      title: "Midnight Hymnal",
      artist: "Stage Test",
      duration: "3:00",
      content: "{title: Midnight Hymnal}\n{key: G}\n{capo: 2}\n[G]Open [D]shapes [(C)]optional",
      tags: [],
    });
    const secondSongId = await db.addSong({
      title: "Encore Tune",
      artist: "Stage Test",
      duration: "2:00",
      content: "{title: Encore Tune}\n{key: C}\n[C]Final [G]chorus",
      tags: [],
    });
    const listId = await db.addSetlist({
      name: "Pacing Test Set",
      songIds: [songId, secondSongId],
      tags: [],
    });
    return { songId, secondSongId, listId };
  }, new URL(page.url()).pathname);

  await page.goto(`./song/${songId}?setlist=${listId}&occurrence=0`);
  await expect(page.locator(".song-page__key")).toHaveText("G");
  await expect(page.locator(".song-view__content .chord--optional")).toHaveText("(C)");
  // Read-only ChordPro {capo: 2} reminder shows without shifting chords or adding a competing control
  await expect(page.locator(".song-page__capo-note")).toHaveText("Capo 2");
  await expect(page.getByLabel("Capo fret")).toHaveCount(0);
  await expect(page.locator(".song-view__content")).toContainText("GD(C)");

  // Transpose bypass toggle (+2 -> 0 -> +2) remains active as the single chord-shifting control
  await page.getByRole("button", { name: "+1", exact: true }).click();
  await page.getByRole("button", { name: "+1", exact: true }).click();
  const bypassBtn = page.locator(".song-view__value-btn");
  await expect(bypassBtn).toHaveText("+2");
  await bypassBtn.click();
  await expect(bypassBtn).toHaveText("0");
  await bypassBtn.click();
  await expect(bypassBtn).toHaveText("+2");

  // Occurrence stepper navigates to next song in setlist (no capo note when not in ChordPro)
  await expect(page.locator(".song-page__set-pos")).toHaveText("1/2");
  await page.getByRole("link", { name: "Next song in setlist" }).click();
  await expect(page).toHaveURL(new RegExp(`/song/${secondSongId}\\?setlist=${listId}&occurrence=1$`));
  await expect(page.locator(".song-page__set-pos")).toHaveText("2/2");
  await expect(page.locator(".song-page__capo-note")).toHaveCount(0);
});

test("setlist duration pacing, stage jumper live edits, and foot pedal presets", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("./");
  const { listId } = await page.evaluate(async (base) => {
    const db = await import(`${base}src/db.ts`);
    const s1 = await db.addSong({
      title: "First Number",
      artist: "Band",
      tempo: 120,
      duration: "2:30",
      content: `{key: Bm}\n${Array.from({ length: 70 }, (_, i) => `[Bm]Line ${i + 1} for paging`).join("\n")}`,
      tags: [],
    });
    const s2 = await db.addSong({
      title: "Second Number",
      artist: "Band",
      tempo: 85,
      content: "{key: G}\n[G]Slow [D]bridge",
      tags: [],
    });
    const listId = await db.addSetlist({
      name: "Live Stage Set",
      songIds: [s1, s2],
      tags: [],
    });
    return { listId };
  }, new URL(page.url()).pathname);

  // Setlist view shows total estimated duration (~6:00 = 2:30 + 3:30 fallback) + BPM pacing
  await page.goto(`./setlist/${listId}`);
  await expect(page.locator(".setlists-page__meta").nth(1)).toHaveText("~6:00");
  await expect(page.locator(".setlists-page__tempo-flow-list")).toHaveText("120 → 85 BPM");

  // Configure Reading mode & Foot pedal preset in Settings, then test Performance view
  await page.goto("./settings");
  await page.getByLabel("Reading mode").selectOption("pages");
  const footPedalSelect = page.getByLabel("Foot pedal preset");
  await expect(footPedalSelect).toHaveValue("standard");

  await page.goto(`./perform/setlist/${listId}`);
  await expect(page.getByRole("button", { name: "Search songs & setlists" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Performance options" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Jump to song in setlist", exact: true })).toBeVisible();
  const controlsToggle = page.getByRole("button", { name: "Song controls", exact: true });
  await expect(controlsToggle).toHaveAttribute("aria-pressed", "false");
  await controlsToggle.click();
  await expect(controlsToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".song-view__controls")).toBeVisible();
  await expect(page.getByLabel("Beat division")).toBeVisible();
  await controlsToggle.click();
  await expect(controlsToggle).toHaveAttribute("aria-pressed", "false");

  const wrapper = page.locator(".song-view__wrapper");
  await page.keyboard.press("PageDown");
  await expect(page.getByText(/Page 2 \/ /)).toBeVisible();
  await expect.poll(() => wrapper.evaluate((n) => n.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator(".performance-page__position")).toHaveText("1/2");
  await page.keyboard.press("PageUp");
  await expect(page.getByText(/Page 1 \/ /)).toBeVisible();
  await expect.poll(() => wrapper.evaluate((n) => n.scrollTop)).toBe(0);

  // Switch pedal preset to Songs only in Settings and confirm PageDown advances immediately to song 2/2
  await page.goto("./settings");
  await page.getByLabel("Foot pedal preset").selectOption("songs");
  await page.goto(`./perform/setlist/${listId}`);
  await expect(page.getByRole("heading", { name: "First Number" })).toBeVisible();
  await expect(page.getByText(/Page 1 \/ /)).toBeVisible();
  await page.keyboard.press("PageDown");
  await expect(page.locator(".performance-page__position")).toHaveText("2/2");
  await expect(page.getByRole("heading", { name: "Second Number" })).toBeVisible();

  // Stage Jumper: live transpose and reorder without leaving /perform/setlist/:id
  const bar = page.locator(".performance-page__bar");
  const initialBarHeight = (await bar.boundingBox())?.height;
  expect(initialBarHeight).toBe(54);
  await page.locator(".performance-page__position").click();
  const jumper = page.locator(".performance-page__jumper");
  await expect(jumper).toBeVisible();
  const secondRow = jumper.locator("li").nth(1);
  await secondRow.getByRole("button", { name: "Transpose Second Number up" }).click();
  await expect(page.locator(".performance-page__key")).toHaveText("Key G#");
  await expect(page.locator(".performance-page__transpose")).toHaveText("T+1");
  expect((await bar.boundingBox())?.height).toBe(initialBarHeight);

  // Bypass transpose right from the top bar chip and restore it
  await page.getByRole("button", { name: "Close setlist jumper" }).click();
  await page.locator(".performance-page__transpose").click();
  await expect(page.locator(".performance-page__key")).toHaveText("Key G");
  await expect(page.locator(".performance-page__transpose")).toHaveText("T+1");
  await expect(page.locator(".performance-page__transpose")).toHaveClass(/--bypassed/);
  expect((await bar.boundingBox())?.height).toBe(initialBarHeight);
  await page.locator(".performance-page__transpose").click();
  await expect(page.locator(".performance-page__key")).toHaveText("Key G#");
  await expect(page.locator(".performance-page__transpose")).not.toHaveClass(/--bypassed/);
  expect((await bar.boundingBox())?.height).toBe(initialBarHeight);

  // Reopen Stage Jumper, move Second Number up to slot 1, then test number key + arrow/Enter selection
  await page.locator(".performance-page__position").click();
  await expect(jumper.locator(".performance-page__jumper-hint")).toHaveText("1–2, ↑↓ + Enter");
  await jumper.locator("li").nth(1).getByRole("button", { name: "Move Second Number up" }).click();
  await expect(page.locator(".performance-page__position")).toHaveText("1/2");
  await expect(jumper.locator("li").first()).toContainText("Second Number");
  await page.keyboard.press("2");
  await expect(jumper).not.toBeVisible();
  await expect(page.locator(".performance-page__position")).toHaveText("2/2");
  await expect(page.getByRole("heading", { name: "First Number" })).toBeVisible();

  await page.keyboard.press("j");
  await expect(jumper).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(jumper).not.toBeVisible();
  await expect(page.locator(".performance-page__position")).toHaveText("1/2");
  await expect(page.getByRole("heading", { name: "Second Number" })).toBeVisible();
});
