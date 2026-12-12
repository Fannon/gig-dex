import { useEffect, useState } from "react";
import { getSetlist, LIBRARY_CHANGED_EVENT, type Setlist, type Song, updateSetlist } from "../db";
import { EditConflict } from "../utils/editConflict";
import { entrySetting, occurrenceSettings, requireSameSetlistEntries } from "../utils/setlistSettings";

export function useSetlistOccurrence(listId: string | null, songId: string | undefined, index: number) {
  const [list, setList] = useState<Setlist>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setList(undefined);
    const load = () => {
      if (!listId) return;
      void getSetlist(listId)
        .then((list) => {
          if (!cancelled) setList(list?.songIds[index] === songId ? list : undefined);
        })
        .catch(() => {
          if (!cancelled) setError("Could not load setlist settings.");
        });
    };
    load();
    window.addEventListener(LIBRARY_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(LIBRARY_CHANGED_EVENT, load);
    };
  }, [listId, songId, index]);
  /** Save the entry's transposition, relative to the song's current key. */
  const transpose = async (value: number, song: Partial<Song> | undefined) => {
    if (!list || saving) return;
    setSaving(true);
    setError("");
    try {
      const updated = await updateSetlist(list.id, (latest) => {
        requireSameSetlistEntries(list, latest);
        const settings = occurrenceSettings(latest);
        settings[index] = entrySetting(song, value);
        return { songSettings: settings };
      });
      setList(updated);
    } catch (error) {
      setError(error instanceof EditConflict ? error.message : "Could not save setlist transpose. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  return { list, setting: list?.songSettings?.[index], transpose, error };
}
