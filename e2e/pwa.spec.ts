import { expect, test } from "@playwright/test";
import { seedLibrary } from "./fixtures";

test("offline settings distinguish local songs, storage protection, installation and backups", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    let granted = false;
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persisted: async () => granted,
        persist: async () => {
          granted = true;
          return true;
        },
        estimate: async () => ({ usage: 1048576, quota: 104857600 }),
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLibrary(page);
  await expect(page.locator(".song-page__title")).toHaveText("Harbor Lights");
  await page.goto("./settings?section=offline");
  const settings = page.getByRole("region", { name: "Offline app" });
  await settings.getByText("Technical details", { exact: true }).click();
  await expect(settings).toContainText("2 songs · 1 setlist stored on this device");
  await expect(settings).toContainText("1.0 MB of 100.0 MB");
  await settings.getByRole("button", { name: "Protect local storage" }).click();
  await expect(settings).toContainText("Persistent storage granted");
  await expect(settings.getByText("Storage protection is on.", { exact: false })).toBeVisible();
  await settings.getByRole("button", { name: "Refresh offline status", exact: true }).click();
  await expect(settings.getByRole("region", { name: "App updates", exact: true }).getByRole("status")).toHaveText(
    "Offline status refreshed.",
  );
  await page.evaluate(() => {
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => {
        document.documentElement.dataset.installPrompt = "shown";
      },
      userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    window.dispatchEvent(event);
  });
  await settings.getByRole("button", { name: "Install Gig-Dex" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-install-prompt", "shown");
  await expect(settings.getByRole("button", { name: "Install Gig-Dex" })).toHaveCount(0);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Export library" }).click();
  await page.getByRole("button", { name: "Offline", exact: true }).click();
  await expect(settings).not.toContainText("No backup exported");
  await context.setOffline(true);
  await expect(settings).toContainText("Offline · cloud sync needs a connection");
  await page.getByLabel("Offline app status", { exact: true }).click();
  await expect(page.getByRole("region", { name: "App status", exact: true })).toContainText("Offline");
  await page.keyboard.press("Escape");
  await settings.getByText("Install on an Android tablet", { exact: true }).click();
  await page.evaluate(() => {
    const route = document.querySelector(".app-route");
    if (route) route.scrollTop = 0;
  });
  await page.screenshot({ path: "reports/pwa/settings-phone.png" });
  await settings.locator("summary").filter({ hasText: "Repair app files" }).scrollIntoViewIfNeeded();
  await settings.locator("summary").filter({ hasText: "Repair app files" }).click();
  await expect(settings.getByRole("button", { name: "Repair app files", exact: true })).toBeDisabled();
  await expect(settings.getByText("Go online before repairing app files.", { exact: true })).toBeVisible();
  await page.screenshot({ path: "reports/pwa/installation-phone.png" });
  await context.setOffline(false);
});

test("storage permission errors appear beside the action without claiming success", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persisted: async () => false,
        persist: async () => {
          throw new Error("Storage permission unavailable");
        },
        estimate: async () => ({}),
      },
    });
  });
  await page.goto("./settings?section=offline");
  const card = page.getByRole("region", { name: "Keep your library on this device", exact: true });
  await card.getByRole("button", { name: "Protect local storage", exact: true }).click();
  await expect(card.getByRole("alert")).toHaveText("Storage permission unavailable");
  await expect(card.getByRole("status")).toHaveCount(0);
});

test("performance wake lock is remembered, retried and released on exit", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await page.addInitScript(() => {
    let requests = 0;
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async () => {
          requests++;
          document.documentElement.dataset.wakeRequests = String(requests);
          if (document.documentElement.dataset.denyWake === "true") throw new Error("Device denied wake lock");
          const lock = new EventTarget();
          return Object.assign(lock, {
            release: async () => {
              document.documentElement.dataset.wakeReleased = "true";
              lock.dispatchEvent(new Event("release"));
            },
          });
        },
      },
    });
  });
  await seedLibrary(page);
  const songUrl = page.url();
  await page.goto("./settings");
  const toggle = page.getByLabel("Keep screen awake");
  await toggle.check();
  await expect(toggle).toBeChecked();
  await page.goto(songUrl);
  await page.evaluate(() => {
    document.documentElement.dataset.denyWake = "true";
  });
  await page.getByRole("link", { name: "Perform", exact: true }).click();
  const retryBtn = page.getByRole("button", { name: /Retry wake lock/i });
  await expect(retryBtn).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.denyWake = "false";
  });
  await retryBtn.click();
  await expect(retryBtn).not.toBeVisible();
  await page.screenshot({ path: "reports/pwa/performance-tablet.png" });
  await page.getByRole("link", { name: "← Exit" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-wake-released", "true");
  await page.getByRole("link", { name: "Perform", exact: true }).click();
  await expect(retryBtn).not.toBeVisible();
  await page.goto("./settings");
  await expect(page.getByLabel("Keep screen awake")).toBeChecked();
});

test("a failed route download shows a recovery view with the library preserved", async ({ page, context }) => {
  await seedLibrary(page);
  await expect(page.getByRole("heading", { name: "Harbor Lights", exact: true })).toBeVisible();
  await context.route("**/src/pages/SettingsPage.tsx*", (route) => route.abort());
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "This view couldn’t load" })).toBeVisible();
  await page.getByRole("link", { name: "Go to your library" }).click();
  await expect(page.locator("#sidebar-songs .library-sidebar__links a")).toHaveCount(2);
});
