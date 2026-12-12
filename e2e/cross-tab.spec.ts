import { expect, type Page, test } from "@playwright/test";
import { answerConfirm, seedLibrary } from "./fixtures";

async function createSong(page: Page, title: string) {
  await page.goto("./song/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.locator("textarea").fill("C\nSynthetic original line");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".song-page__title")).toHaveText(title);
}
async function renameSong(page: Page, title: string) {
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".song-page__title")).toHaveText(title);
}

test("saved songs, setlists and deletions refresh other tabs without focus or another local mutation", async ({
  page,
  context,
}) => {
  const observer = await context.newPage();
  await observer.goto("./");
  await expect(observer.getByRole("heading", { name: "No songs yet", exact: true })).toBeVisible();
  const initial = await observer.evaluate(() => {
    const counts = { focus: 0, mutations: 0 };
    Object.defineProperty(window, "crossTabCounts", { value: counts });
    window.addEventListener("focus", () => counts.focus++);
    window.addEventListener("gig-dex-library-mutated", () => counts.mutations++);
    return performance.timeOrigin;
  });
  await createSong(page, "Shared rehearsal");
  const songUrl = page.url();
  const home = observer.locator(".home-page__songs");
  await expect(home.getByRole("link", { name: /Shared rehearsal/ })).toBeVisible();
  await renameSong(page, "Renamed rehearsal");
  await expect(home.getByRole("link", { name: /Renamed rehearsal/ })).toBeVisible();
  await expect(home.getByRole("link", { name: /Shared rehearsal/ })).toHaveCount(0);

  await observer
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Setlists", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Setlists", exact: true })
    .click();
  await page.getByRole("button", { name: "New setlist", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "New setlist", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill("Shared set");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(observer.locator(".setlists-page__title")).toHaveText("Shared set");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Edit setlist", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill("Renamed set");
  await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(observer.locator(".setlists-page__title")).toHaveText("Renamed set");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Delete setlist", exact: true }).click();
  await expect(observer.getByText("No setlists yet", { exact: true })).toBeVisible();

  await observer
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Songs", exact: true })
    .click();
  await page.goto(songUrl);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Delete song", exact: true }).click();
  await expect(observer.getByRole("heading", { name: "No songs yet", exact: true })).toBeVisible();
  expect(await observer.evaluate(() => performance.timeOrigin)).toBe(initial);
  expect(await observer.evaluate(() => Reflect.get(window, "crossTabCounts"))).toEqual({ focus: 0, mutations: 0 });
});

test("other tabs refresh the sidebar while preserving dirty song drafts and the current performance", async ({
  page,
  context,
}) => {
  await createSong(page, "Original rehearsal");
  const editor = await context.newPage();
  await editor.goto(`${page.url()}?edit=true`);
  await editor.getByLabel("Title", { exact: true }).fill("Unsaved draft");
  await renameSong(page, "Saved in another tab");
  await expect(editor.locator("#sidebar-songs").getByRole("link", { name: /Saved in another tab/ })).toBeVisible();
  await expect(editor.getByLabel("Title", { exact: true })).toHaveValue("Unsaved draft");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerConfirm(editor, "Discard changes");
  await expect(editor.locator(".song-page__title")).toHaveText("Saved in another tab");
  await editor.getByRole("link", { name: "Perform", exact: true }).click();
  // The song page has the same heading while the performance route is still loading.
  const performanceTitle = editor
    .getByRole("toolbar", { name: "Performance controls" })
    .getByRole("heading", { name: "Saved in another tab", exact: true });
  await expect(performanceTitle).toBeVisible();
  await editor.evaluate(() => {
    Reflect.set(window, "performanceRefreshes", 0);
    window.addEventListener("gig-dex-library-changed", () => {
      Reflect.set(window, "performanceRefreshes", Reflect.get(window, "performanceRefreshes") + 1);
    });
  });
  await renameSong(page, "Next rehearsal");
  await expect.poll(() => editor.evaluate(() => Reflect.get(window, "performanceRefreshes"))).toBeGreaterThan(0);
  await expect(performanceTitle).toBeVisible();
  await expect(editor.locator(".song-view__content")).toContainText("Synthetic original line");
  await editor.getByRole("link", { name: "← Exit", exact: true }).click();
  await expect(editor.locator("#sidebar-songs").getByRole("link", { name: /Next rehearsal/ })).toBeVisible();
});

test("changing beat division onstage preserves lyrics saved in another tab", async ({ page, context }) => {
  await createSong(page, "Meter rehearsal");
  const stage = await context.newPage();
  await stage.goto(page.url());
  await stage.getByRole("link", { name: "Perform", exact: true }).click();
  await expect(stage.getByRole("toolbar", { name: "Performance controls" })).toBeVisible();
  await expect(stage.locator(".song-view__content")).toContainText("Synthetic original line");

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("textarea").fill("D\nSynthetic revised line");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".song-view__content")).toContainText("Synthetic revised line");

  await stage.getByRole("button", { name: "Performance options" }).click();
  await stage.getByLabel("Beat division").selectOption("6/8");
  await expect(stage.getByLabel("Beat division")).toHaveValue("6/8");
  await expect(stage.locator(".song-view__content")).toContainText("Synthetic original line");
  await page.reload();
  await expect(page.locator(".song-view__content")).toContainText("Synthetic revised line");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("6/8");
});

test("a stale song draft stays open when another tab saves first", async ({ page, context }) => {
  await createSong(page, "Original rehearsal");
  const editor = await context.newPage();
  await editor.goto(page.url());
  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await editor.getByLabel("Title", { exact: true }).fill("Unsaved draft");
  await renameSong(page, "Newer saved title");

  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("This song changed elsewhere");
  await expect(editor.getByLabel("Title", { exact: true })).toHaveValue("Unsaved draft");
  await editor.getByRole("button", { name: "Delete song", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("This song changed elsewhere");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerConfirm(editor, "Discard changes");
  await expect(editor.locator(".song-page__title")).toHaveText("Newer saved title");
});

test("setlist metadata can save over entry changes and rejects a stale metadata draft", async ({ page, context }) => {
  const { setlistId } = await seedLibrary(page);
  await page.goto(`./setlist/${setlistId}`);
  const editor = await context.newPage();
  await editor.goto(page.url());
  const openDraft = (tab: Page) => tab.getByRole("button", { name: "Edit", exact: true }).click();
  const draft = editor.getByRole("dialog", { name: "Edit setlist" });

  await openDraft(editor);
  await draft.getByLabel("Name", { exact: true }).fill("Updated gig");
  await page.getByRole("button", { name: "Move song 1 down" }).click();
  await expect(page.locator(".setlists-page__song").first()).toContainText("Mountain Road");
  await draft.getByRole("button", { name: "Save changes" }).click();
  await expect(editor.getByRole("heading", { name: "Updated gig", level: 1, exact: true })).toBeVisible();
  await expect(editor.locator(".setlists-page__song").first()).toContainText("Mountain Road");

  await openDraft(editor);
  await draft.getByLabel("Name", { exact: true }).fill("Unsaved gig");
  await expect(page.getByRole("heading", { name: "Updated gig", level: 1, exact: true })).toBeVisible();
  await openDraft(page);
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Newer saved gig");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Newer saved gig", level: 1, exact: true })).toBeVisible();

  await draft.getByRole("button", { name: "Save changes" }).click();
  await expect(draft.getByRole("alert")).toContainText("Setlist details changed elsewhere");
  await expect(draft.getByLabel("Name", { exact: true })).toHaveValue("Unsaved gig");
  await draft.getByRole("button", { name: "Delete setlist", exact: true }).click();
  await expect(draft.getByRole("alert")).toContainText("This setlist changed elsewhere");
});

test("onstage transpose cannot overwrite a setlist reordered in another tab", async ({ page, context }) => {
  const { setlistId } = await seedLibrary(page);
  await page.goto(`./setlist/${setlistId}`);
  const stage = await context.newPage();
  await stage.goto(`./perform/setlist/${setlistId}`);
  await expect(stage.getByRole("heading", { name: "Harbor Lights" })).toBeVisible();
  await page.getByRole("button", { name: "Move song 1 down" }).click();
  await expect(page.locator(".setlists-page__song").first()).toContainText("Mountain Road");

  await stage.getByRole("button", { name: "Performance options" }).click();
  await stage.getByRole("button", { name: "Song controls" }).click();
  await stage.getByRole("button", { name: "+1", exact: true }).click();
  await expect(stage.getByRole("alert")).toContainText("The setlist changed elsewhere");
  await expect(stage.getByRole("heading", { name: "Harbor Lights" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".setlists-page__song").first()).toContainText("Mountain Road");
  await expect(page.locator(".setlists-page__song").filter({ hasText: "T+1" })).toHaveCount(0);
});

test("Dropbox checks wait across tabs and closing the active tab releases the next check", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    localStorage.setItem("byoid:dropbox_app_key", "testappkey123");
    sessionStorage.setItem(
      "dropbox_tokens",
      JSON.stringify({
        access_token: "mock-access",
        expiresAt: Date.now() + 3600000,
        account_id: "dbid:tabs",
        appKey: "testappkey123",
      }),
    );
  });
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route("https://api.dropboxapi.com/2/files/list_folder", async (route) => {
    const call = ++calls;
    if (call === 1) await gate;
    await route.fulfill({ json: { entries: [], has_more: false } }).catch(() => {});
  });
  try {
    await page.goto("./settings?section=sync");
    await expect.poll(() => calls).toBe(1);
    const next = await context.newPage();
    await next.goto("./settings?section=sync");
    const host = next.getByRole("region", { name: "Dropbox sync", exact: true });
    await expect(host.getByRole("button", { name: "Waiting for another tab…", exact: true })).toBeDisabled();
    expect(calls).toBe(1);
    await expect(next.locator(".workspace-sync-link")).toHaveAttribute("data-syncing", "true");
    // A closed or crashed owner must not leave a persistent stale lock behind.
    await page.close();
    await expect.poll(() => calls).toBe(2);
    await expect(host.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
    await expect(next.locator(".workspace-sync-link")).toHaveAttribute("data-syncing", "false");
    await expect(next.locator(".workspace-sync-link")).toHaveAttribute("data-needs-attention", "false");
    await host.getByRole("button", { name: "Sync now", exact: true }).click();
    await expect.poll(() => calls).toBe(3);
    await expect(host.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
  } finally {
    release();
  }
});
