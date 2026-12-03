import { highlightPresentation, isCustomHighlight } from "../lib/highlightColor";
import { useEffect, useRef, useState } from "react";
import Chevron from "./Chevron";
import { supabase, HIGHLIGHT_COLORS, type Highlight, type HighlightColor, type Note, type Tag, type VerseTag } from "../lib/supabase";
import { BOOKS } from "../data/bibleBooks";
import TagPicker from "./TagPicker";
import SermonNotesView from "./SermonNotesView";
import PrayerListView from "./PrayerListView";
import Icon from "./Icon";
import { TestingMarker } from "./FeatureRelease";
import { useFeature } from "../lib/features";
import "./SocialConfirm.css";
import { cacheAllNotes, recallAllNotes } from "../lib/offlineNotes";
import { isNetworkError } from "../lib/offlineCache";
import { offlineNotes, refreshPending, useOfflineSyncedTick } from "../lib/offlineSync";
import { checkContent } from "../lib/contentFilter";
import { isNativeApp, saveFile } from "../lib/nativeShare";

export type NotesTab = "verse" | "sermon" | "prayer";

interface MyNotesPanelProps {
  userId: string | null | undefined;
  onGoToVerse: (reference: string) => void;
  expand?: boolean;
  style?: React.CSSProperties;
  hidden?: boolean;
  refreshKey?: number;
  /** Free-text filter from the header search bar (only shown while Notes is the active panel) —
   * matched live against each entry's note/quote text, no submit needed. */
  searchQuery?: string;
  /** A sermon note to open immediately — set when someone taps "Take notes on this" on a church's
   * outline. Forces the Sermon Notes tab on the way, because the note that was just created lives
   * there and dropping them on the verse-notes tab would be a dead end. */
  openSermonNoteId?: string | null;
  onOpenedSermonNote?: () => void;
}

interface Entry {
  key: string;
  book: string;
  chapter: number;
  startVerse: number;
  endVerse: number;
  note?: Note;
  verseTags: VerseTag[];
}

const TRANSLATION_LABELS: Record<string, string> = { web: "WEB", kjv: "KJV", asv: "ASV" };

function translationLabel(id: string | undefined): string {
  if (!id) return "";
  return TRANSLATION_LABELS[id] ?? id.toUpperCase();
}

function bookOrder(book: string): number {
  const idx = BOOKS.findIndex((b) => b.name === book);
  return idx === -1 ? BOOKS.length : idx;
}

function refLabel(e: Entry): string {
  return e.startVerse === e.endVerse ? `${e.book} ${e.chapter}:${e.startVerse}` : `${e.book} ${e.chapter}:${e.startVerse}-${e.endVerse}`;
}

/** True once a note has actually been edited after it was written. created_at and updated_at are both
 * defaulted to now() on insert and land a few microseconds apart, so a small tolerance keeps
 * never-edited notes from claiming they were. */
function isEdited(note: Note): boolean {
  return new Date(note.updated_at).getTime() - new Date(note.created_at).getTime() > 2000;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export default function MyNotesPanel({
  userId,
  onGoToVerse,
  expand,
  style,
  hidden,
  refreshKey,
  searchQuery,
  openSermonNoteId,
  onOpenedSermonNote,
}: MyNotesPanelProps) {
  const [selectedTab, setTab] = useState<NotesTab>("verse");
  // Tapping the tab that is already active closes any open editor inside it (no Back button there).
  const [resetSignal, setResetSignal] = useState(0);
  const pickTab = (t: NotesTab) => {
    if (t === tab) setResetSignal((n) => n + 1);
    else setTab(t);
  };
  // Feature stages (lib/features.ts). A tab whose feature is in Testing is not drawn, and if it was
  // the selected one the panel falls back to My Notes rather than rendering a tab that isn't there.
  const sermonFeature = useFeature("sermon_notes");
  const prayerFeature = useFeature("prayer_list");
  const tab: NotesTab =
    (selectedTab === "sermon" && !sermonFeature.visible) || (selectedTab === "prayer" && !prayerFeature.visible)
      ? "verse"
      : selectedTab;

  // A fork arriving from ChurchPanel has to land on the Sermon Notes tab — the row it just created
  // is there, and leaving the reader on the verse-notes tab would look like nothing happened.
  useEffect(() => {
    if (openSermonNoteId) setTab("sermon");
  }, [openSermonNoteId]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [verseTags, setVerseTags] = useState<VerseTag[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [loading, setLoading] = useState(false);
  const [bookFilter, setBookFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [openTagPickerKey, setOpenTagPickerKey] = useState<string | null>(null);
  const [newTagName, setNewTagName] = useState("");
  /** Id of the note currently open in its inline editor (only ever one at a time), plus its
   * working copy — the saved note in `notes` is left untouched until Save succeeds, so Cancel is
   * just dropping the draft and a failed save keeps the reader's typing on screen. */
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  /** The note whose "Delete note" was tapped: deleting waits for "Yes, delete" (there is no undo). */
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<string | null>(null);
  const [deleteNoteError, setDeleteNoteError] = useState<{ id: string; message: string } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [exportMenuOpen]);

  const fetchAll = async () => {
    if (!userId) {
      setNotes([]);
      setTags([]);
      setVerseTags([]);
      setHighlights([]);
      return;
    }
    setLoading(true);
    const [notesRes, tagsRes, verseTagsRes, highlightsRes] = await Promise.all([
      supabase.from("notes").select("*").eq("user_id", userId),
      supabase.from("tags").select("*").eq("user_id", userId).order("name"),
      supabase.from("verse_tags").select("*").eq("user_id", userId),
      supabase.from("highlights").select("*").eq("user_id", userId),
    ]);
    let allNotes: Note[];
    if (!notesRes.error) {
      allNotes = (notesRes.data as Note[] | null) ?? [];
      void cacheAllNotes(userId, allNotes);
    } else {
      allNotes = (isNetworkError(notesRes.error) ? await recallAllNotes(userId) : null) ?? [];
    }
    setNotes(await offlineNotes.overlayPending(userId, allNotes));
    setTags((tagsRes.data as Tag[] | null) ?? []);
    setVerseTags((verseTagsRes.data as VerseTag[] | null) ?? []);
    setHighlights((highlightsRes.data as Highlight[] | null) ?? []);
    setLoading(false);
  };

  const offlineSyncedTick = useOfflineSyncedTick();
  useEffect(() => {
    fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, refreshKey, offlineSyncedTick]);

  const tagsById = Object.fromEntries(tags.map((t) => [t.id, t]));

  // Every note gets its own entry (keyed by note id, not range) — two notes can share the exact same
  // verse range without one silently hiding the other. Verse tags attach to every note-entry sharing
  // their range; a range with only a tag (no note at all) still gets its own standalone entry.
  const entriesByKey = new Map<string, Entry>();
  notes.forEach((n) => {
    const key = `note:${n.id}`;
    entriesByKey.set(key, { key, book: n.book, chapter: n.chapter, startVerse: n.start_verse, endVerse: n.end_verse, note: n, verseTags: [] });
  });
  verseTags.forEach((vt) => {
    const matchingNoteEntries = [...entriesByKey.values()].filter(
      (e) => e.note && e.book === vt.book && e.chapter === vt.chapter && e.startVerse === vt.start_verse && e.endVerse === vt.end_verse
    );
    if (matchingNoteEntries.length > 0) {
      matchingNoteEntries.forEach((e) => e.verseTags.push(vt));
      return;
    }
    const rangeKey = `range:${vt.book}|${vt.chapter}|${vt.start_verse}|${vt.end_verse}`;
    const existing = entriesByKey.get(rangeKey);
    if (existing) existing.verseTags.push(vt);
    else entriesByKey.set(rangeKey, { key: rangeKey, book: vt.book, chapter: vt.chapter, startVerse: vt.start_verse, endVerse: vt.end_verse, verseTags: [vt] });
  });

  const allEntries = [...entriesByKey.values()].sort((a, b) => {
    const byBook = bookOrder(a.book) - bookOrder(b.book);
    if (byBook !== 0) return byBook;
    if (a.chapter !== b.chapter) return a.chapter - b.chapter;
    return a.startVerse - b.startVerse;
  });

  const booksWithEntries = [...new Set(allEntries.map((e) => e.book))].sort((a, b) => bookOrder(a) - bookOrder(b));
  const tagCounts = Object.fromEntries(
    tags.map((t) => [t.id, allEntries.filter((e) => e.verseTags.some((vt) => vt.tag_id === t.id)).length])
  );

  const trimmedSearch = searchQuery?.trim().toLowerCase() ?? "";

  const visibleEntries = allEntries.filter((e) => {
    if (bookFilter && e.book !== bookFilter) return false;
    if (tagFilter && !e.verseTags.some((vt) => vt.tag_id === tagFilter)) return false;
    if (trimmedSearch) {
      const haystack = `${e.note?.note_text ?? ""} ${e.note?.quoted_text ?? ""} ${refLabel(e)}`.toLowerCase();
      if (!haystack.includes(trimmedSearch)) return false;
    }
    return true;
  });

  // Group into consecutive runs so each book only gets one header, in the already-sorted order.
  const groups: { book: string; entries: Entry[] }[] = [];
  visibleEntries.forEach((e) => {
    const last = groups[groups.length - 1];
    if (last && last.book === e.book) last.entries.push(e);
    else groups.push({ book: e.book, entries: [e] });
  });

  const handleDeleteNote = async (id: string) => {
    setConfirmDeleteNoteId(null);
    setDeleteNoteError(null);
    const { error } = await supabase.from("notes").delete().eq("id", id);
    // The row used to vanish even when the delete failed, so the note came back on the next load.
    if (error) {
      setDeleteNoteError({ id, message: "Couldn't delete the note — try again." });
      return;
    }
    setNotes((prev) => prev.filter((n) => n.id !== id));
    if (editingNoteId === id) cancelEdit();
  };

  const startEdit = (note: Note) => {
    setEditingNoteId(note.id);
    setEditDraft(note.note_text);
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingNoteId(null);
    setEditDraft("");
    setEditError(null);
    setSavingEdit(false);
  };

  /** Writes the edited text back to the row this panel already holds in state (the list is a plain
   * fetch, not a realtime subscription), so the change shows without a refetch. On failure the
   * editor stays open with the draft intact rather than discarding what was typed. */
  const handleSaveEdit = async (note: Note) => {
    const text = editDraft.trim();
    if (!text || savingEdit) return;
    if (text === note.note_text) {
      cancelEdit();
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    const updatedAt = new Date().toISOString();
    const { data, error } = await supabase
      .from("notes")
      .update({ note_text: text, updated_at: updatedAt })
      .eq("id", note.id)
      .select()
      .single();
    setSavingEdit(false);
    if (error && isNetworkError(error) && userId) {
      // No signal: keep the edit on this device; it syncs later and never overwrites a newer version.
      const queued = await offlineNotes.enqueueEdit(userId, note, text);
      void refreshPending(userId);
      setNotes((prev) => prev.map((n) => (n.id === queued.id ? queued : n)));
      cancelEdit();
      return;
    }
    if (error || !data) {
      setEditError(error?.message ? `Couldn't save: ${error.message}` : "Couldn't save your changes. Your text is still here — try again.");
      return;
    }
    const saved = data as Note;
    setNotes((prev) => prev.map((n) => (n.id === saved.id ? saved : n)));
    cancelEdit();
  };

  /** Public notes show as a post on this account's profile and friends can comment on them. */
  const handleToggleNotePublic = async (note: Note) => {
    const nextPublic = !note.is_public;
    if (nextPublic) {
      const filtered = checkContent(note.note_text);
      if (!filtered.ok) {
        window.alert(filtered.message);
        return;
      }
    }
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, is_public: nextPublic } : n)));
    await supabase.from("notes").update({ is_public: nextPublic }).eq("id", note.id);
  };

  const handleRemoveTag = async (verseTagId: string) => {
    await supabase.from("verse_tags").delete().eq("id", verseTagId);
    setVerseTags((prev) => prev.filter((vt) => vt.id !== verseTagId));
  };

  const highlightsForEntry = (e: Entry) =>
    highlights.filter((h) => h.book === e.book && h.chapter === e.chapter && h.start_verse === e.startVerse && h.end_verse === e.endVerse);

  /** Highlights the exact quoted-text span this note was captured from — only possible for notes saved
   * after quoted_start_offset/quoted_end_offset started being tracked. */
  const handleCreateEntryHighlight = async (entry: Entry, color: HighlightColor) => {
    if (!userId || !entry.note || entry.note.quoted_start_offset == null || entry.note.quoted_end_offset == null) return;
    const { data, error } = await supabase
      .from("highlights")
      .insert({
        user_id: userId,
        book: entry.book,
        chapter: entry.chapter,
        start_verse: entry.note.start_verse,
        end_verse: entry.note.end_verse,
        translation: entry.note.translation,
        start_offset: entry.note.quoted_start_offset,
        end_offset: entry.note.quoted_end_offset,
        color,
      })
      .select()
      .single();
    if (!error && data) setHighlights((prev) => [...prev, data as Highlight]);
  };

  const handleRemoveEntryHighlight = async (highlightId: string) => {
    await supabase.from("highlights").delete().eq("id", highlightId);
    setHighlights((prev) => prev.filter((h) => h.id !== highlightId));
  };

  const isEntryTagged = (entry: Entry, tagId: string) => entry.verseTags.some((vt) => vt.tag_id === tagId);

  const handleToggleEntryTag = async (entry: Entry, tagId: string) => {
    if (!userId) return;
    const existing = verseTags.find(
      (vt) => vt.tag_id === tagId && vt.book === entry.book && vt.chapter === entry.chapter && vt.start_verse === entry.startVerse && vt.end_verse === entry.endVerse
    );
    if (existing) {
      await supabase.from("verse_tags").delete().eq("id", existing.id);
      setVerseTags((prev) => prev.filter((vt) => vt.id !== existing.id));
    } else {
      const translation = entry.note?.translation ?? entry.verseTags[0]?.translation ?? "web";
      const { data, error } = await supabase
        .from("verse_tags")
        .insert({ user_id: userId, book: entry.book, chapter: entry.chapter, start_verse: entry.startVerse, end_verse: entry.endVerse, translation, tag_id: tagId })
        .select()
        .single();
      if (!error && data) setVerseTags((prev) => [...prev, data as VerseTag]);
    }
  };

  /** Creates a new custom tag (reusing an existing one of the same name if it already exists) and applies it to this entry. */
  const handleAddNewTagToEntry = async (entry: Entry) => {
    if (!userId) return;
    const name = newTagName.trim();
    if (!name) return;
    setNewTagName("");
    const existingTag = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    let tag = existingTag;
    if (!tag) {
      const { data, error } = await supabase.from("tags").insert({ user_id: userId, name }).select().single();
      if (error || !data) return;
      tag = data as Tag;
      setTags((prev) => [...prev, tag!].sort((a, b) => a.name.localeCompare(b.name)));
    }
    if (!isEntryTagged(entry, tag.id)) await handleToggleEntryTag(entry, tag.id);
  };

  const handlePrint = () => {
    setExportMenuOpen(false);
    window.print();
  };

  const handleExportWord = () => {
    setExportMenuOpen(false);
    const filterLabel = [tagFilter && tagsById[tagFilter]?.name, bookFilter].filter(Boolean).join(" — ");
    const title = `My Notes${filterLabel ? ` (${filterLabel})` : ""}`;
    const bodyHtml = groups
      .map(
        (g) => `
      <h2>${escapeHtml(g.book)}</h2>
      ${g.entries
        .map((e) => {
          const tagNames = e.verseTags.map((vt) => tagsById[vt.tag_id]?.name).filter(Boolean);
          return `
        <p><strong>${escapeHtml(refLabel(e))}</strong></p>
        ${e.note?.quoted_text ? `<p><em>"${escapeHtml(e.note.quoted_text)}"${e.note.translation ? ` (${escapeHtml(translationLabel(e.note.translation))})` : ""}</em></p>` : ""}
        ${e.note ? `<p>${escapeHtml(e.note.note_text)}</p>` : `<p><em>(tagged verse, no note)</em></p>`}
        ${tagNames.length ? `<p>Tags: ${tagNames.map(escapeHtml).join(", ")}</p>` : ""}
        <hr/>
      `;
        })
        .join("")}
    `
      )
      .join("");
    const html = `<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(
      title
    )}</h1>${bodyHtml || "<p>No notes or tagged verses match this filter.</p>"}</body></html>`;
    const blob = new Blob(["﻿", html], { type: "application/msword" });
    setExportError(null);
    saveFile(blob, "my-notes.doc").catch((err) => setExportError(err instanceof Error ? err.message : "Couldn't export. Please try again."));
  };

  return (
    <div className={`my-notes-panel ${expand ? "panel-expand" : ""} ${hidden ? "bible-panel-hidden" : ""}`} style={expand ? undefined : style}>
      <div className="notes-tab-switcher no-print">
        <button type="button" className={tab === "verse" ? "active" : ""} onClick={() => pickTab("verse")}>
          My Notes
        </button>
        {sermonFeature.visible && (
          <button type="button" className={tab === "sermon" ? "active" : ""} onClick={() => pickTab("sermon")}>
            Sermon Notes
            <TestingMarker show={sermonFeature.inTesting} />
          </button>
        )}
        {prayerFeature.visible && (
          <button type="button" className={tab === "prayer" ? "active" : ""} onClick={() => pickTab("prayer")}>
            Prayer List
            <TestingMarker show={prayerFeature.inTesting} />
          </button>
        )}
      </div>

      {tab === "sermon" && (
        <SermonNotesView
          userId={userId}
          searchQuery={searchQuery}
          openNoteId={openSermonNoteId}
          onOpenedNote={onOpenedSermonNote}
          resetSignal={resetSignal}
        />
      )}

      {tab === "prayer" && <PrayerListView userId={userId} searchQuery={searchQuery} resetSignal={resetSignal} />}

      {tab === "verse" && !userId && (
        <p className="bible-status no-print">Log in (or continue as guest) to write and see notes.</p>
      )}

      {tab === "verse" && userId && (
        <>
          {/* Both filters wear a visible caption. They shipped as two identical unlabelled grey
              selects side by side, and tag filtering was reported as a MISSING FEATURE by someone
              looking straight at it: "All tags" reads as a heading, not as a control, and nothing
              said the second box was about tags at all. The book one is captioned too — a labelled
              control next to an unlabelled one just moves the ambiguity. The aria-labels stay: they
              are longer than the visible text and contain it, so the accessible name still says
              "Filter by …" without breaking WCAG 2.5.3. */}
          <div className="my-notes-filters no-print">
            <label className="my-notes-filter">
              <span className="my-notes-filter-label">Book</span>
              <select className="bible-nav-select" aria-label="Filter by book" value={bookFilter} onChange={(e) => setBookFilter(e.target.value)}>
                <option value="">All books ({allEntries.length})</option>
                {booksWithEntries.map((b) => (
                  <option key={b} value={b}>
                    {b} ({allEntries.filter((e) => e.book === b).length})
                  </option>
                ))}
              </select>
            </label>
            <label className="my-notes-filter">
              <span className="my-notes-filter-label">Tag</span>
              <select className="bible-nav-select" aria-label="Filter by tag" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
                <option value="">All tags</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({tagCounts[t.id] ?? 0})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="my-notes-export no-print" ref={exportMenuRef}>
            <button type="button" className="my-notes-export-button" onClick={() => setExportMenuOpen((o) => !o)}>
              Export <Chevron open={exportMenuOpen} kind="menu" size={18} className="chev-inline" />
            </button>
            {exportMenuOpen && (
              <div className="my-notes-export-dropdown">
                {/* window.print() does nothing in the app's WebView, so the row is web only. */}
                {!isNativeApp() && (
                  <button type="button" onClick={handlePrint}>
                    <Icon name="printer" inline /> Print / Save as PDF
                  </button>
                )}
                <button type="button" onClick={handleExportWord}>
                  <Icon name="doc" inline /> Export to Word
                </button>
              </div>
            )}
          </div>

          {exportError && <p className="bible-status no-print" role="alert">{exportError}</p>}

          {loading && <p className="bible-status no-print">Loading…</p>}

          {!loading && visibleEntries.length === 0 && (
            <p className="bible-status no-print">
              {allEntries.length === 0
                ? 'No notes or tags yet — select some text in the Bible reader and choose "Note" or "Tag" to add one.'
                : "Nothing matches this filter."}
            </p>
          )}

          <h1 className="my-notes-print-title">
            My Notes{[tagFilter && tagsById[tagFilter]?.name, bookFilter].filter(Boolean).length > 0
              ? ` (${[tagFilter && tagsById[tagFilter]?.name, bookFilter].filter(Boolean).join(" — ")})`
              : ""}
          </h1>

          <div className="my-notes-list">
            {groups.map((group) => (
              <div key={group.book} className="my-notes-book-group">
                <h4 className="my-notes-book-heading">{group.book}</h4>
                {group.entries.map((e) => (
                  <div key={e.key} className="my-notes-item">
                    <button type="button" className="my-notes-ref no-print" onClick={() => onGoToVerse(`${e.book} ${e.chapter}`)}>
                      {refLabel(e)}
                    </button>
                    <strong className="my-notes-ref-print">{refLabel(e)}</strong>
                    {e.note?.quoted_text && (
                      <p className="verse-popup-quoted">
                        "{e.note.quoted_text}"
                        {e.note.translation && <span className="my-notes-translation-tag"> ({translationLabel(e.note.translation)})</span>}
                      </p>
                    )}
                    {e.note && editingNoteId === e.note.id && (
                      <div className="my-notes-edit no-print">
                        <textarea
                          className="my-notes-edit-textarea"
                          value={editDraft}
                          onChange={(ev) => setEditDraft(ev.target.value)}
                          rows={4}
                          maxLength={8000}
                          aria-label="Edit note"
                          autoFocus
                        />
                        {editError && <p className="my-notes-edit-error">{editError}</p>}
                        <div className="my-notes-edit-actions">
                          <button
                            type="button"
                            className="my-notes-edit-save"
                            onClick={() => handleSaveEdit(e.note!)}
                            disabled={!editDraft.trim() || savingEdit}
                          >
                            {savingEdit ? "Saving…" : "Save"}
                          </button>
                          <button type="button" onClick={cancelEdit} disabled={savingEdit}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                    {e.note && editingNoteId !== e.note.id && (
                      <p className="my-notes-text">
                        {e.note.note_text}
                        {isEdited(e.note) && <span className="my-notes-edited-flag"> (edited)</span>}
                      </p>
                    )}
                    {!e.note && <p className="my-notes-text my-notes-text-muted">(tagged verse, no note)</p>}
                    {e.verseTags.length > 0 && (
                      <div className="my-notes-tag-chips">
                        {e.verseTags.map((vt) => {
                          const tag = tagsById[vt.tag_id];
                          if (!tag) return null;
                          return (
                            <span key={vt.id} className="my-notes-tag-chip">
                              {tag.name}
                              <button type="button" className="no-print" aria-label={`Remove tag ${tag.name}`} onClick={() => handleRemoveTag(vt.id)}>
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {(highlightsForEntry(e).length > 0 || (e.note?.quoted_start_offset != null && e.note?.quoted_end_offset != null)) && (
                      <div className="my-notes-highlight-row no-print">
                        {e.note?.quoted_start_offset != null &&
                          e.note?.quoted_end_offset != null &&
                          HIGHLIGHT_COLORS.map((color) => (
                            <button
                              key={color}
                              type="button"
                              className={`verse-popup-color verse-popup-color-${color}`}
                              aria-label={`Highlight ${color}`}
                              onClick={() => handleCreateEntryHighlight(e, color)}
                            />
                          ))}
                        {highlightsForEntry(e).map((h) => (
                          <span key={h.id} className={`my-notes-highlight-chip ${highlightPresentation(h.color, "my-notes-highlight-chip").className}`} style={highlightPresentation(h.color).style}>
                            <button type="button" aria-label={`Remove ${isCustomHighlight(h.color) ? "custom" : h.color} highlight`} onClick={() => handleRemoveEntryHighlight(h.id)}>
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="my-notes-tag-toggle no-print">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenTagPickerKey((k) => (k === e.key ? null : e.key));
                          setNewTagName("");
                        }}
                      >
                        {openTagPickerKey === e.key ? "Close tags" : "+ Tag"}
                      </button>
                    </div>
                    {openTagPickerKey === e.key && (
                      <TagPicker
                        tags={tags}
                        isActive={(tagId) => isEntryTagged(e, tagId)}
                        onToggle={(tagId) => handleToggleEntryTag(e, tagId)}
                        newTagName={newTagName}
                        onNewTagNameChange={setNewTagName}
                        onAddNewTag={() => handleAddNewTagToEntry(e)}
                      />
                    )}
                    {e.note && (
                      <div className="my-notes-actions no-print">
                        <label className="my-notes-public-toggle">
                          <input
                            type="checkbox"
                            checked={e.note.is_public}
                            onChange={() => handleToggleNotePublic(e.note!)}
                          />
                          {e.note.is_public ? <><Icon name="players" inline /> Friends — shows on your profile to your friends</> : <><Icon name="lock" inline /> Private</>}
                        </label>
                        {confirmDeleteNoteId === e.note.id ? (
                          <div className="my-notes-actions-buttons confirm-inline" role="group" aria-label="Confirm delete">
                            <span className="confirm-inline-question">Delete this note?</span>
                            <button type="button" className="confirm-inline-yes" onClick={() => handleDeleteNote(e.note!.id)}>
                              Yes, delete
                            </button>
                            <button type="button" className="confirm-inline-no" onClick={() => setConfirmDeleteNoteId(null)}>
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="my-notes-actions-buttons">
                            {editingNoteId !== e.note.id && (
                              <button type="button" className="my-notes-edit-button" onClick={() => startEdit(e.note!)}>
                                ✎ Edit
                              </button>
                            )}
                            <button type="button" className="my-notes-delete" onClick={() => setConfirmDeleteNoteId(e.note!.id)}>
                              Delete note
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {e.note && deleteNoteError?.id === e.note.id && (
                      <p className="comment-status">{deleteNoteError.message}</p>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
