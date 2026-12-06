import { expect, test } from "@playwright/test";
import { answerConfirm, seedLibrary } from "./fixtures";

test("perform a repeated setlist, paginate, remember position and pulse tempo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  const { song, list } = await page.evaluate(async (base) => {
    const db = await import(`${base}src/db.ts`);
    const song = await db.addSong({
      title: "Performance fixture",
      artist: "Test",
      tempo: 120,
      content: `{title: Performance fixture}\n${Array.from({ length: 90 }, (_, i) => `[C]Original line ${i + 1} for reading`).join("\n")}`,
      tags: [],
    });
    const list = await db.addSetlist({ name: "Repeated gig", songIds: [song, song], tags: [] });
    return { song, list };
  }, new URL(page.url()).pathname);
  await page.goto(`./perform/setlist/${list}`);
  await expect(page.getByRole("heading", { name: "Performance fixture" })).toBeVisible();
  await page.getByRole("button", { name: "Performance options", exact: true }).click();
  await page.getByLabel("Reading mode").selectOption("pages");
  await expect(page.getByRole("button", { name: "Next page" })).toBeEnabled();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText(/Page 2 \/ /)).toBeVisible();
  const wrapper = page.locator(".song-view__wrapper");
  await expect.poll(() => wrapper.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  const position = await wrapper.evaluate((node) => node.scrollTop);
  await expect(page.getByRole("button", { name: "Stop visual tempo at 120 BPM" })).toBeVisible();
  await expect(page.locator(".tempo-indicator__dots .active")).toHaveCount(1);
  await expect.poll(() => page.locator(".tempo-indicator__dots .active").getAttribute("data-beat")).not.toBe("1");
  await page.keyboard.press("ArrowRight");
  const progress = page.getByRole("progressbar", { name: "Setlist progress" });
  await expect(progress).toHaveAttribute("aria-valuetext", "Song 2 of 2");
  await expect(progress.locator("[data-current=true]")).toHaveCount(1);
  await expect(progress.locator("[data-current=false]")).toHaveCount(1);
  await expect(page.locator(".performance-page__position")).toHaveText("2/2");
  await expect.poll(() => wrapper.evaluate((node) => node.scrollTop)).toBe(0);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => wrapper.evaluate((node) => node.scrollTop)).toBeCloseTo(position, 0);
  await page.keyboard.press("ArrowRight");
  await page.reload();
  await expect(page.locator(".performance-page__position")).toHaveText("2/2");
  await page.screenshot({ path: "reports/performance/phone.png" });
  while (await page.getByRole("button", { name: "Next page", exact: true }).isEnabled())
    await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.locator(".reading-line").last()).toBeInViewport();
  await page.screenshot({ path: "reports/performance/phone-last-page.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await page.screenshot({ path: "reports/performance/desktop.png" });
  await page.goto(`./song/${song}`);
  await expect(page.getByRole("link", { name: "Perform", exact: true })).toBeVisible();
});

test("unsaved song edits survive rejected navigation, cancellation and browser Back", async ({ page }) => {
  await seedLibrary(page);
  // Open the song in-app so browser Back stays within Gig-Dex.
  await page
    .locator("#sidebar-songs")
    .getByRole("link", { name: /Mountain Road/ })
    .click();
  await expect(page.locator(".song-page__title")).toHaveText("Mountain Road");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Unsaved title");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Setlists", exact: true })
    .click();
  await answerConfirm(page, "Keep editing");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Unsaved title");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerConfirm(page, "Keep editing");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Unsaved title");
  await page.evaluate(() => history.back());
  await answerConfirm(page, "Keep editing");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Unsaved title");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".song-page__title")).toHaveText("Unsaved title");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Setlists", exact: true })
    .click();
  await expect(page.locator("#sidebar-songs .library-sidebar__links a")).toContainText([
    "Harbor Lights",
    "Unsaved title",
  ]);
});

test("setlist drafts survive rejected Escape and cancel, and save without discard prompts", async ({ page }) => {
  await page.goto("./setlists");
  await page.getByRole("button", { name: "New setlist", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "New setlist", exact: true });
  await modal.getByLabel("Name", { exact: true }).fill("Unsaved setlist");
  await page.keyboard.press("Escape");
  await answerConfirm(page, "Keep editing");
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel("Name", { exact: true })).toHaveValue("Unsaved setlist");
  await modal.getByRole("button", { name: "Create", exact: true }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator(".setlists-page__title")).toContainText("Unsaved setlist");
});

test("compact performance header, meter dots, keyboard and swipe navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  const list = await page.evaluate(async () => {
    const { addSong, addSetlist } = await import(`${new URL(".", location.href).pathname}src/db.ts`);
    const first = await addSong({
      title: "First synthetic song",
      artist: "",
      tempo: 120,
      time: "6/8",
      key: "C",
      tags: [],
      content: "{key: C}\n{subtitle: Live version}\n[C]First synthetic line",
    });
    const second = await addSong({
      title: "Second synthetic song",
      artist: "",
      tempo: 120,
      key: "F",
      tags: [],
      content: "{key: F}\n[F]Second synthetic line",
    });
    return addSetlist({ name: "Synthetic Meter Gig", songIds: [first, second] });
  });
  await page.goto(`./perform/setlist/${list}`);
  await expect(page.getByRole("heading", { name: "First synthetic song" })).toBeVisible();
  const toolbar = page.getByRole("toolbar", { name: "Performance controls" });
  await expect(toolbar.getByText("Live version", { exact: true })).toBeVisible();
  await expect(toolbar.getByText("Key C", { exact: true })).toBeVisible();
  await expect(toolbar.locator(".performance-page__transpose")).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "Stop visual tempo at 120 BPM" })).toContainText("120 BPM | 6/8");
  await expect(toolbar).not.toContainText("Synthetic Meter Gig");
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(6);
  const firstBeat = page.locator(".tempo-indicator__dots > span").first();
  await expect(firstBeat).toHaveCSS("height", "23px");
  await expect(firstBeat).toHaveCSS("border-radius", "3px");
  const tempoLabel = await page.locator(".tempo-indicator__label").boundingBox();
  expect((await firstBeat.boundingBox())?.x).toBeGreaterThan(tempoLabel?.x ?? 0);
  expect(
    await page.locator(".performance-page__bar").evaluate((el) => el.getBoundingClientRect().height),
  ).toBeLessThanOrEqual(76);
  await expect(page.getByRole("button", { name: /Next song|Previous song/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Performance options", exact: true }).click();
  await page.getByLabel("Beat division").selectOption("8/8");
  await page.getByRole("button", { name: "Close performance options" }).click();
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(8);
  await page.getByRole("button", { name: "Stop visual tempo at 120 BPM" }).click();
  await page.getByRole("button", { name: "Start visual tempo at 120 BPM" }).click();
  await expect(page.locator('.tempo-indicator__dots [data-first="true"]')).toHaveClass("active");
  const firstColor = await page
    .locator('.tempo-indicator__dots [data-first="true"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(page.locator('.tempo-indicator__dots [data-beat="2"]')).toHaveClass("active");
  const otherColor = await page
    .locator('.tempo-indicator__dots [data-beat="2"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(firstColor).not.toBe(otherColor);
  await page.screenshot({ path: "reports/performance/eight-dots-phone.png" });
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "Second synthetic song" })).toBeVisible();
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(4);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("heading", { name: "First synthetic song" })).toBeVisible();
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(8);
  await page.reload();
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(8);
  const swipe = async (dx: number, dy: number) =>
    page.locator(".song-view__wrapper").evaluate(
      (target, { dx, dy }) => {
        const start = new Touch({ identifier: 1, target, clientX: 250, clientY: 300 });
        const end = new Touch({ identifier: 1, target, clientX: 250 + dx, clientY: 300 + dy });
        target.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            touches: [start],
            changedTouches: [start],
          }),
        );
        target.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [end] }));
      },
      { dx, dy },
    );
  await swipe(-20, -140);
  await expect(page.getByRole("heading", { name: "First synthetic song" })).toBeVisible();
  await swipe(-140, 10);
  await expect(page.getByRole("heading", { name: "Second synthetic song" })).toBeVisible();
  await swipe(140, 0);
  await expect(page.getByRole("heading", { name: "First synthetic song" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Performance options", exact: true }).click();
  await page.getByLabel("Beat division").selectOption("6/8");
  await page.getByRole("button", { name: "Close performance options" }).click();
  await expect(page.locator(".tempo-indicator__dots > span")).toHaveCount(6);
  await expect(toolbar).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Toggle sidebar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop visual tempo at 120 BPM" })).toBeVisible();
  for (const width of [1440, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await toolbar.evaluate((el) => el.getBoundingClientRect().height)).toBe(54);
    await expect(toolbar.getByRole("button", { name: "Fullscreen", exact: true })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "Performance options", exact: true })).toBeVisible();
    expect(await page.locator(".song-view__wrapper").evaluate((el) => el.getBoundingClientRect().top)).toBe(54);
    expect(await toolbar.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
    await page.screenshot({ path: `reports/performance/navbar-${width}.png` });
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator(".performance-page > .performance-page__bar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop visual tempo at 120 BPM" })).toBeVisible();
  await page.screenshot({ path: "reports/performance/separate-bar-tablet.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(toolbar).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop visual tempo at 120 BPM" })).toBeVisible();
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect(page.locator(".performance-page > .performance-page__bar")).toBeVisible();
  await page.getByRole("button", { name: "Performance options", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Performance options" })).toBeVisible();
  await page.getByRole("button", { name: "Close performance options" }).click();
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect(toolbar).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "Second synthetic song" })).toBeVisible();
  await toolbar.getByRole("link", { name: "← Exit" }).click();
  await expect(page).toHaveURL(new RegExp(`/setlist/${list}$`));
  await expect(page.getByRole("complementary", { name: "Library sidebar" })).toHaveCount(0);
  await page.getByRole("button", { name: /Second synthetic song/ }).click();
  await page.getByRole("link", { name: "Open song", exact: true }).click();
  await expect(page).toHaveURL(/\/song\/[^?]+\?setlist=[^&]+&occurrence=1$/);
  const sidebarToggle = page.getByRole("button", { name: "Toggle sidebar" });
  await expect(sidebarToggle).toHaveAttribute("aria-expanded", "false");
  await sidebarToggle.click();
  await expect(page.getByRole("complementary", { name: "Library sidebar" })).toBeVisible();
  await expect(page.locator(".song-page__title")).toHaveText("Second synthetic song");
  await expect(page.locator(".performance-page__bar")).toHaveCount(0);
  await page.getByRole("link", { name: "Perform", exact: true }).click();
  await expect(page.locator(".performance-page__position")).toHaveText("2/2");
  await page.keyboard.press("ArrowLeft");
  await toolbar.getByRole("link", { name: "← Exit" }).click();
  await expect(page).toHaveURL(/\/song\/[^?]+\?setlist=[^&]+&occurrence=0$/);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("6/8");
  await page.getByRole("button", { name: "Advanced (ChordPro)" }).click();
  await expect(page.locator("#advanced-content")).toContainText("{time: 6/8}");
});
