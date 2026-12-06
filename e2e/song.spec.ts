import { expect, test } from "@playwright/test";
import { seedLibrary } from "./fixtures";

test.describe("Song Page", () => {
  test("should navigate to song detail and display content", async ({ page }) => {
    await seedLibrary(page);
    await expect(page.locator("#sidebar-songs .library-sidebar__links a")).toHaveCount(2);

    // Verify song page loaded
    await expect(page.locator(".song-page__title")).toContainText("Harbor Lights");
    await expect(page.locator(".song-page__artist")).toContainText("by Fixture Band");
    await expect(page.locator(".song-page__key")).toHaveText("G");
    await expect(page.locator(".tempo-indicator__label")).toHaveText("72 BPM | 4/4");
    await expect(page.locator(".song-page__title-row")).not.toContainText("4/4");
  });

  test("should transpose song", async ({ page }) => {
    await seedLibrary(page);

    // Get initial key display
    await expect(page.locator(".song-page__key")).toHaveText("G");
    await expect(page.locator(".tempo-indicator__label")).toHaveText("72 BPM | 4/4");
    await expect(page.locator(".song-page__title-row")).not.toContainText("4/4");

    // Get transpose value
    const transposeValue = page.getByRole("group", { name: "Transpose", exact: true }).locator(".song-view__value");
    await expect(transposeValue).toContainText("0");

    // Transpose up
    await page.getByRole("button", { name: "+1" }).click();
    await expect(transposeValue).toContainText("+1");
    await expect(page.locator(".song-page__key")).toHaveText(/^(Ab|G#)$/);

    // Transpose down
    await page.getByRole("button", { name: "-1" }).click();
    await page.getByRole("button", { name: "-1" }).click();
    await expect(transposeValue).toContainText("-1");
  });

  test("should adjust font size", async ({ page }) => {
    await seedLibrary(page);

    await page.getByRole("button", { name: "Display options", exact: true }).click();

    // Get current font size value
    const fontSizeValue = page
      .locator(".song-view__control-group")
      .filter({ hasText: "Font size" })
      .locator(".song-view__value");

    // Capture initial size
    const initialSizeText = await fontSizeValue.innerText();

    // Increase font size (also disables auto-fit)
    await page.getByRole("button", { name: "A+" }).click();
    await expect(fontSizeValue).not.toContainText(initialSizeText);
  });

  test("should toggle chords visibility", async ({ page }) => {
    await seedLibrary(page);

    // Chords should be visible initially
    const content = page.locator(".song-view__content");
    await expect(content).not.toHaveClass(/song-view__content--hide-chords/);

    await page.getByRole("button", { name: "Display options", exact: true }).click();

    // Toggle chords off
    await page.locator(".song-view__toggle").click();
    await expect(content).toHaveClass(/song-view__content--hide-chords/);

    // Toggle chords back on
    await page.locator(".song-view__toggle").click();
    await expect(content).not.toHaveClass(/song-view__content--hide-chords/);
  });

  test("should create a new song", async ({ page }) => {
    await page.goto("./song/new");

    // Fill in song details
    await page.locator('input[placeholder="Song title"]').fill("Test Song");
    await page.locator('input[placeholder="Artist name"]').fill("Test Artist");
    await page.locator('input[placeholder="G"]').fill("C");
    await page.locator("textarea").fill(`{title: Test Song}
{artist: Test Artist}
{key: C}

[C]This is a [G]test [Am]song`);

    // Save the song
    await page.getByRole("button", { name: "Save" }).click();

    // Wait for navigation
    await page.waitForURL(/\/song\/[^/]+$/);

    // Verify song is displayed
    await expect(page.locator(".song-page__title")).toContainText("Test Song");
  });

  test("should edit existing song", async ({ page }) => {
    await seedLibrary(page);

    // Click edit button
    await page.getByRole("button", { name: "Edit" }).click();

    // Verify edit mode
    await expect(page.locator('input[placeholder="Song title"]')).toBeVisible();

    // Update title
    await page.locator('input[placeholder="Song title"]').fill("Harbor Lights (Updated)");

    // Save changes
    await page.getByRole("button", { name: "Save" }).click();

    // Verify update
    await expect(page.locator(".song-page__title")).toContainText("Harbor Lights (Updated)");
  });

  test("main Songs navigation opens the library overview", async ({ page }) => {
    await seedLibrary(page);

    await expect(page.locator(".song-page__title")).toHaveText("Harbor Lights");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Songs", exact: true })
      .click();

    await expect(page.getByRole("main").getByRole("heading", { name: "Songs" })).toBeVisible();
    await expect(page.locator("#sidebar-songs .library-sidebar__links a")).toHaveCount(2);
    await expect(page).toHaveURL(/\/$/);
    await page
      .getByRole("main")
      .getByRole("link", { name: /Harbor Lights/ })
      .click();
    await expect(page.locator(".song-page__title")).toHaveText("Harbor Lights");
  });

  test("delete lives in the editor and Undo restores the song and its setlist entry", async ({ page }) => {
    const { setlistId } = await seedLibrary(page);
    await expect(page.getByRole("button", { name: "Delete song", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Delete song", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#sidebar-songs .library-sidebar__links a")).toHaveCount(1);
    const toast = page.getByRole("status").filter({ hasText: "Deleted “Harbor Lights”." });
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator(".song-page__title")).toHaveText("Harbor Lights");
    await page.goto(`./setlist/${setlistId}`);
    await expect(page.locator(".setlists-page__song strong")).toHaveText(["Harbor Lights", "Mountain Road"]);
  });
});
