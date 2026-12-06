import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A small synthetic library for specs that need songs but do not test the
 * in-app demo songs. Keeping it separate lets the demo content change freely.
 */
export const FIXTURE_SONGS = [
  {
    title: "Harbor Lights",
    artist: "Fixture Band",
    key: "G",
    tempo: 72,
    tags: ["slow", "ballad"],
    content: `{title: Harbor Lights}
{artist: Fixture Band}
{key: G}
{tempo: 72}

{start_of_verse: Verse 1}
[G]Harbor lights are [C]glowing [G]bright
[G]Boats come home a[D]cross the [G]night
{end_of_verse}

{start_of_chorus: Chorus}
[C]Steady now, [G]steady [D]on
[C]Sing until the [D]night is [G]gone
{end_of_chorus}`,
  },
  {
    title: "Mountain Road",
    artist: "Fixture Band",
    key: "C",
    tempo: 110,
    time: "3/4",
    tags: ["waltz"],
    content: `{title: Mountain Road}
{artist: Fixture Band}
{key: C}
{tempo: 110}
{time: 3/4}

{start_of_verse: Verse 1}
[C]Up the mountain [F]road we [C]go
[Am]Singing high and [G]singing [C]low
{end_of_verse}

{start_of_verse: Instrumental}
[C] [F] [G] [C]
{end_of_verse}`,
  },
];

/** Seed the fixture library and a setlist through the app's database (dev server only), then open the first song. */
export async function seedLibrary(page: Page) {
  await page.goto("./");
  const ids = await page.evaluate(
    async ({ base, songs }) => {
      const { addSetlist, addSong } = await import(`${base}src/db.ts`);
      const songIds: string[] = [];
      for (const song of songs) songIds.push(await addSong(song));
      const setlistId: string = await addSetlist({ name: "Fixture Gig", songIds });
      return { songIds, setlistId };
    },
    { base: new URL(page.url()).pathname, songs: FIXTURE_SONGS },
  );
  await page.goto(`./song/${ids.songIds[0]}`);
  return ids;
}

/**
 * Production builds cannot import app modules, so add the demo songs through the UI.
 * Returns what was created so specs do not depend on the demo content.
 */
export async function addDemoSongs(page: Page) {
  await page.getByRole("button", { name: "Add demo songs", exact: true }).click();
  const title = await page.locator(".song-page__title").innerText();
  const count = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("GigDexDB");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const counting = db.transaction("songs").objectStore("songs").count();
          counting.onerror = () => reject(counting.error);
          counting.onsuccess = () => {
            db.close();
            resolve(counting.result);
          };
        };
      }),
  );
  return { title, count };
}

/** Answer the app's confirmation dialog with the named button. */
export async function answerConfirm(page: Page, button: string) {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

export async function searchLibrary(page: Page, query: string) {
  await page.getByRole("button", { name: "Search songs & setlists", exact: true }).click();
  const search = page.getByRole("dialog", { name: "Search library" });
  await search.getByLabel("Search songs and setlists").fill(query);
  return search;
}

/** WCAG contrast ratio of an element's text against its blended ancestor backgrounds. */
export async function textContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const rgba = (value: string) => {
      const channels = (value.match(/[\d.]+/g) ?? []).map(Number);
      return [channels[0], channels[1], channels[2], channels[3] ?? 1];
    };
    const blend = (front: number[], back: number[]) =>
      front.slice(0, 3).map((channel, index) => channel * front[3] + back[index] * (1 - front[3]));
    const ancestors: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) ancestors.unshift(node);
    let background = [255, 255, 255];
    for (const ancestor of ancestors) background = blend(rgba(getComputedStyle(ancestor).backgroundColor), background);
    const foreground = blend(rgba(getComputedStyle(element).color), background);
    const luminance = (channels: number[]) => {
      const [r, g, b] = channels.map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const values = [luminance(foreground), luminance(background)];
    return {
      text: element.textContent?.trim().slice(0, 80),
      ratio: (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
    };
  });
}
