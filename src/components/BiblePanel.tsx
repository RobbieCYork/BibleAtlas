import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import VerseText from "./VerseText";
import type { ClippedHighlight } from "./VerseText";
import TagPicker from "./TagPicker";
import ReferencePicker from "./ReferencePicker";
import BookIntroView from "./BookIntroView";
import FitLabel from "./FitLabel";
import ReadingPlansView from "./ReadingPlansView";
import { READING_PLANS_ENABLED } from "../lib/features";
import { BOOKS } from "../data/bibleBooks";
import { shouldNavigate, suggestReference } from "../lib/bibleReference";
import { fetchPassage } from "../lib/biblePassage";
import { READING_PLANS, formatPlanDayReference, type ReadingPlan, type ReadingPlanDay } from "../data/readingPlans";
import {
  supabase,
  chapterReadCutoff,
  fetchPlanProgress,
  flushReadingTimeReliably,
  chaptersReadThisMonth,
  mergeLocalPlanProgress,
  setPlanDayDone,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  type Highlight,
  type Note,
  type Tag,
  type VerseTag,
  type Profile,
} from "../lib/supabase";
import { showSaveFailed } from "../lib/saveFailedNotice";
import { getCaretRectForTextOffset, getTextOffsetInRoot } from "../lib/domTextOffset";
import { keepSheetAboveKeyboard, opensOnScreenKeyboard } from "../lib/onScreenKeyboard";
import { setActiveScripture } from "../lib/reportContext";
import {
  CHAPTER_AUDIO_CREDIT,
  CHAPTER_AUDIO_CREDIT_SHORT,
  chapterAudioUrl,
  fallbackChapterAudioUrl,
} from "../lib/chapterAudio";
import { clipRangeForVerse, comparePosition } from "../lib/verseRange";
import { shareFilename, verseCardSpec, type ShareCardSpec } from "../lib/shareCard";
import ShareCardModal from "./ShareCardModal";
import { track } from "../lib/analytics";
import HighlightHandles from "./HighlightHandles";
import Icon from "./Icon";
import { TRANSLATIONS, getStoredTranslation, translationFor, useBibleTranslation } from "../lib/bibleTranslation";
import { PACKS } from "../lib/offline/catalog";
import { useDownloadSummary } from "../lib/offline/bibles";
import { useOnline } from "../lib/offline/useOnline";
import { searchDownloaded, searchHosted, hitMatchesWholeWords } from "../lib/offline/text";
import { saveChapter, savedChapter, savedTags, saveTags, type ChapterAnnotations } from "../lib/offline/annotations";
import { saveLastPosition } from "../lib/offline/lastPosition";
import { OfflineBiblesSheet } from "./OfflineBibles";
import { TOUR_ANCHORS } from "../data/welcomeTour";
import HighlightColorSheet from "./HighlightColorSheet";
import { askForAccount, GUEST_PROMPTS } from "../lib/accountPrompt";
import {
  highlightHex,
  highlightOpacity,
  isCustomHighlight,
  nearestNamedColor,
  sameHighlightColor,
} from "../lib/highlightColor";

interface BiblePanelProps {
  /** Phone only. `undefined` (desktop) keeps the control row inside the reader. An element means the
   * ‹ Book Chapter ▾ › group and the listen icon are drawn into that element in the top bar; `null`
   * means the phone's top bar is not showing the reader right now (another tab, or search open), so
   * the controls are not drawn at all. */
  headerSlot?: HTMLElement | null;
  reference: string | null;
  /** Bumped by the caller on every "go to this reference" request — the load effect keys off this
   * (in addition to `reference`) so re-navigating to the same reference string still triggers a load. */
  referenceNonce?: number;
  onSelectLocation: (id: string) => void;
  onSelectPoi: (id: string) => void;
  /** Plan-day variants of the two map-focus callbacks above: same pin focus, but on mobile the
   * reader stays on the Bible tab — the tap's primary intent is reading the day's passage, so the
   * map focus happens silently in the background. */
  onPlanDaySelectLocation: (id: string) => void;
  onPlanDaySelectPoi: (id: string) => void;
  onSelectPerson: (id: string) => void;
  onSelectTopic: (id: string) => void;
  expand?: boolean;
  style?: React.CSSProperties;
  /** Signed-in (or guest) user id — when set, every chapter load is saved as their reading position,
   * and highlights/notes for the current chapter are loaded and can be created. */
  userId?: string | null;
  /** One-shot translation to apply the next time `reference` changes — used to restore a saved position. */
  restoreTranslation?: string;
  /** Kept mounted but visually hidden (rather than unmounted) so book/chapter/search state survives
   * switching to another mobile tab and back. */
  hidden?: boolean;
  /** Called after a note, tag, or verse-tag is saved/deleted, so the My Notes panel (which fetches
   * once on mount) knows to refetch. */
  onNotesChanged?: () => void;
  /** Word/phrase search now lives in the app header (only shown while Bible is the active panel) —
   * these mirror the reference/referenceNonce pattern so submitting there (Enter key) runs a search
   * here without duplicating the search UI inside the panel itself. */
  externalSearchQuery?: string;
  externalSearchNonce?: number;
  /** One-shot request from a details-panel reflection prompt's "Journal this" (see App): once the
   * request's reference has loaded as the current chapter, open the note composer anchored to that
   * reference's first verse with the prompt quoted into the draft. The nonce makes journaling the
   * same prompt twice still re-trigger. */
  journalRequest?: { reference: string; prompt: string; nonce: number } | null;
  /** Bumped by the mobile "More" sheet's "Reading Plans" entry and the desktop account-menu
   * equivalent (see App/MobileTabBar/AuthButton) — pops this panel straight to the Reading Plans
   * view, resuming whichever plan was last open. Undefined until first triggered so mounting doesn't
   * switch away from whatever's currently being read. */
  openReadingPlansRequest?: number;
  /** One-shot request from the Timeline's Books-of-the-Bible band — opens straight to that book's
   * Introduction (see handleBookSelect/handleChapterSelect below for the same setCurrentBook +
   * setShowIntro pair, triggered here for a book that may not currently be selected at all). */
  openBookIntroRequest?: { book: string; nonce: number } | null;
  /** Set only while the currently-open Book Introduction was reached via the Timeline's
   * Books-of-the-Bible band (App gates this on its detailsHistory back-trail) — passed straight
   * through to BookIntroView as its "Back to Timeline" affordance. */
  onBookIntroBack?: () => void;
  /** True while App is still resolving the session and (for a signed-in user) any saved reading
   * position — holds back the cold-start welcome screen below so a returning reader doesn't see it
   * flash before their restored chapter lands. See App's bibleInitializing. */
  initializing?: boolean;
}

interface VerseData {
  book_name: string;
  chapter: number;
  verse: number;
  text: string;
}

interface PassageResult {
  reference: string;
  verses: VerseData[];
  translationName: string;
  /** Which translation these words are, for the rights line under them. */
  translationId: string;
}

/** The translation select's last entry, which opens the downloads window instead of choosing. */

const annotationKey = (userId: string, book: string, chapter: number, translationId: string) =>
  JSON.stringify([userId, book, chapter, translationId]);

const translationName = (id: string) => translationFor(id)?.name ?? id.toUpperCase();

const offlineMessage = (id: string) => `You're offline, and the ${translationName(id)} isn't downloaded on this device.`;

/** Wraps each occurrence of a searched word in <mark>. Plain-text split, never innerHTML. */
function markMatches(text: string, query: string): ReactNode {
  const words = query.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return text;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
  return text.split(re).map((part, i) => (i % 2 === 1 ? <mark key={i} className="search-hit-mark">{part}</mark> : part));
}

interface SearchHit {
  book: number;
  chapter: number;
  verse: number;
  text: string;
}

/** A stretch of Scripture the action sheet is acting on. May span more than one verse; offsets are
 * relative to their own verse's text (start_offset to start_verse's, end_offset to end_verse's) —
 * the same coordinate system Highlight and Note rows use. */
interface VerseRange {
  startVerse: number;
  startOffset: number;
  endVerse: number;
  endOffset: number;
}

/** The one unified verse-action sheet. Whether it was opened by dragging out a fresh selection, by
 * tapping an existing highlight, or by tapping a verse's note/tag indicator, it shows the same full set
 * of actions — colour swatches (apply / change / remove), the notes already on this range with edit
 * and delete, "Add note", Tag, and Share — and reflects the current state of the range rather than
 * offering a single dead-end "remove" the way the old separate highlight/note popups did. */
interface VerseActionsPopup extends VerseRange {
  kind: "verse-actions";
  /** True when this sheet was raised by the reader dragging out a text selection — those close again
   * when the selection is cleared (tapping elsewhere), whereas a sheet raised by tapping an existing
   * highlight or a verse's note/tag indicator has no selection behind it and must survive. */
  openedBySelection?: boolean;
  /** True once we've cleared the native selection on touchend (so iOS has nothing left to show its
   * Copy/Look Up menu over) and swapped in our own preview mark in its place. Must stay false/absent
   * while a native selection is still live — mutating the DOM under an active native selection
   * causes the browser to reset/corrupt it (see the touchend handler below). */
  viaTouch?: boolean;
  /** The highlight row this range currently wears, if any — set when the sheet was opened by tapping
   * an existing highlight, when the selection sits inside one, or once a swatch has been tapped here.
   * Drives which swatch reads as active (and so carries the ✕ that removes it), and makes a tap on a
   * *different* swatch re-colour that same row instead of inserting a duplicate overlapping one. */
  highlightId?: string;
}

type NoteEditorPopup = VerseRange & {
  kind: "note-editor";
  quotedText: string;
  /** Writing a note always highlights the text it's about (owner's item 3) — this is the colour
   * that highlight will get on save, seeded from any highlight already on the range and
   * changeable from the swatches inside the composer. */
  highlightColor: HighlightColor;
  /** Existing highlight on this range, if any — re-coloured on save rather than duplicated. */
  highlightId?: string;
  /** Sheet to return to after Save/Cancel, so composing a note doesn't dead-end the sheet. */
  returnTo?: VerseActionsPopup;
};

/** Everything the bottom action sheet can be showing at once. */
type PopupState =
  | VerseActionsPopup
  | NoteEditorPopup
  | { kind: "tag-picker"; startVerse: number; endVerse: number; returnTo?: VerseActionsPopup };

/** bible-api.com's reference parser treats "<Book> 1" as verse 1 (not "chapter 1, every verse") for
 * every book that has only a single chapter — since "1" alone is genuinely ambiguous between chapter
 * and verse there. Requesting an explicit verse range sidesteps it; each book's last verse number is
 * listed here (confirmed against the API itself: the number requested is valid, N+1 is not). */
const SINGLE_CHAPTER_BOOK_LAST_VERSE: Record<string, number> = {
  Obadiah: 21,
  Philemon: 25,
  "2 John": 13,
  "3 John": 14,
  Jude: 25,
};

/** `short` is the code used in the reader's copy ("Read the downloaded WEB"); `label` is the full
 * name, which is what the Settings > Bible version list, the accessible name and the tooltip all say. */

/* THE CONTROL ROW HAS NO TEXT-SIZE THRESHOLD ANY MORE, AND MUST NOT GROW ONE BACK.
 *
 * A `ROW_STACKS_ABOVE = 1.2` used to live here: above it the row split in two, chapter navigation
 * full-width on its own line and the two chips sharing the line below. The owner reads at 1.45, so
 * that is the layout he actually had — two rows of chrome, which is the exact thing the change that
 * introduced it set out to remove. He asked for one row at every setting, and said in as many words
 * that he would rather see a chapter name on two lines with the controls beside it than a tidy row
 * of controls costing him a whole extra line of vertical space.
 *
 * So the row is one row now, at 0.8 through 1.8, and nothing in this file knows about text size.
 * What gives instead is the chapter NAME — it wraps, and the type on the row grows more slowly than
 * the reader's setting so that it can. Both are `--row-tsz` in App.css; see .bible-passage-header
 * there for the arithmetic and the measurements behind it. If this row ever needs to change shape
 * again, change it there — a threshold here is what put two rows in front of the owner twice.
 */

const MAX_SEARCH_RESULTS = 30;

/** Writing a note always highlights the text it's about (owner's item 3). Yellow is the default —
 * the plain "I marked this" colour — and the composer offers the full swatch row to change it before
 * saving, or the sheet afterwards. */
const DEFAULT_NOTE_HIGHLIGHT_COLOR: HighlightColor = "yellow";

/* The chapter-audio bar's "was it left open" preference (localStorage `bible-audio-bar-open`) was
 * dropped when the bar was: with the transport folded into the Listen button there is no open state
 * left to remember — a reload always lands with nothing playing, and the button says so. The stale
 * key on existing devices is inert; nothing reads it. */

function findBookIndex(name: string): number {
  return BOOKS.findIndex((b) => b.name.toLowerCase() === name.toLowerCase());
}

/** Pulls the book name, chapter number, and (when present) first verse number out of any verse
 * reference, e.g. "1 Corinthians 13:4-7" -> {book: "1 Corinthians", chapter: 13, verse: 4}. */
function parseBookChapter(ref: string): { book: string; chapter: number; verse?: number } | null {
  const match = ref.trim().match(/^(.*?)\s+(\d+)(?::(\d+)(?:-\d+)?)?$/);
  if (!match) return null;
  return {
    book: match[1].trim(),
    chapter: parseInt(match[2], 10),
    verse: match[3] ? parseInt(match[3], 10) : undefined,
  };
}

/** Strips the Strong's-number and match-highlight markup bolls.life embeds in search result text. */
function cleanSearchText(raw: string): string {
  return raw.replace(/<S>\d+<\/S>/g, "").replace(/<\/?mark>/g, "");
}

export default function BiblePanel({
  reference,
  referenceNonce,
  headerSlot,
  onSelectLocation,
  onSelectPoi,
  onPlanDaySelectLocation,
  onPlanDaySelectPoi,
  onSelectPerson,
  onSelectTopic,
  expand,
  style,
  userId,
  restoreTranslation,
  hidden,
  onNotesChanged,
  externalSearchQuery,
  externalSearchNonce,
  journalRequest,
  openReadingPlansRequest,
  openBookIntroRequest,
  onBookIntroBack,
  initializing,
}: BiblePanelProps) {
  // The saved "Bible version" preference, shared with Settings (lib/bibleTranslation).
  const [translation, setTranslation] = useBibleTranslation();
  /** The translation the on-screen chapter was last requested in — lets a change made elsewhere
   * (My Profile) reload the open chapter without double-loading the chip's own change. */
  const loadedTranslationRef = useRef(translation);
  const online = useOnline();
  const downloads = useDownloadSummary();
  const offlineOffered = PACKS.length > 0 || downloads.ids.length > 0;
  const [offlineSheetOpen, setOfflineSheetOpen] = useState(false);
  /** The chapter last asked for, so it can be opened in a downloaded translation instead. */
  const wantedChapterRef = useRef<{ book: string; chapter: number } | null>(null);
  const [passage, setPassage] = useState<PassageResult | null>(null);
  const [currentBook, setCurrentBook] = useState<string | null>(null);
  const [currentChapter, setCurrentChapter] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [boundaryMessage, setBoundaryMessage] = useState<string | null>(null);
  /** True while showing the selected book's Introduction (an entry in the chapter picker) instead
   * of a loaded chapter. currentChapter/passage are left untouched while true, so leaving the intro
   * (picking a real chapter, or a key-passage link) can resume exactly where reading left off. */
  const [showIntro, setShowIntro] = useState(false);
  /** True while showing the Reading Plans view instead of a loaded chapter — same state-driven view
   * swap as showIntro above, so leaving the plans (loading any chapter) resumes reading in place. */
  const [showPlans, setShowPlans] = useState(false);
  /** Which plan's day list the plans view has open (null = the plan cards). Kept here, not in
   * ReadingPlansView, so jumping out to read a day and coming back lands on the same plan. */
  const [openPlanId, setOpenPlanId] = useState<string | null>(null);
  /** Completed day numbers per plan id — localStorage for guests, Supabase (with a silent
   * localStorage fallback while the table doesn't exist) once logged in. */
  const [planProgress, setPlanProgress] = useState<Record<string, number[]>>({});
  /** Whether the book/chapter/verse sheet behind the chapter heading is open. */
  const [referencePickerOpen, setReferencePickerOpen] = useState(false);

  const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
  // The words the current results were searched for, kept only so the match can be marked in each
  // row. Set together with the results and never read for anything else.
  const [searchedQuery, setSearchedQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [pendingScrollVerse, setPendingScrollVerse] = useState<number | null>(null);
  /** Verse currently wearing the temporary "you landed here" background flash — set alongside the
   * pending scroll so a deep link lands the eye on the exact verse, cleared once the flash ends. */
  const [flashVerse, setFlashVerse] = useState<number | null>(null);
  const verseRefs = useRef<Record<number, HTMLParagraphElement | null>>({});
  const textRefs = useRef<Record<number, HTMLSpanElement | null>>({});
  /** The scrollable reading area (see .bible-panel-scroll) — passed to HighlightHandles so its
   * portaled knobs reposition as the chapter scrolls underneath them. */
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  /** Live (uncommitted) position of a highlight boundary being dragged via HighlightHandles — null
   * whenever no drag is in progress. Rendered in place of the highlight's stored offsets both for
   * the handles themselves and for the highlight's own on-screen extent, so the mark grows/shrinks
   * live as the user drags. Persisted (delete+insert — see handleHighlightDragEnd) only on release. */
  const [handleDrag, setHandleDrag] = useState<{
    highlightId: string;
    startVerse: number;
    startOffset: number;
    endVerse: number;
    endOffset: number;
  } | null>(null);

  const [highlights, setHighlights] = useState<Highlight[]>([]);
  /** Mirror of `highlights` readable from the document-level mouseup/touchend listeners, which are
   * registered once (empty dep array) and would otherwise close over the first render's empty array. */
  const highlightsRef = useRef<Highlight[]>([]);
  highlightsRef.current = highlights;
  const [notes, setNotes] = useState<Note[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [verseTags, setVerseTags] = useState<VerseTag[]>([]);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  /** Draft of the always-open "Add a note..." box in the verse sheet (separate from `noteDraft`, which
   * belongs to the full note editor). */
  const [inlineNoteDraft, setInlineNoteDraft] = useState("");
  const [savingInlineNote, setSavingInlineNote] = useState(false);
  const inlineNoteRef = useRef<HTMLTextAreaElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const actionsRowRef = useRef<HTMLDivElement>(null);
  /** While the inline note box or the Colors sheet holds focus, the native text selection is gone (focus
   * moved into a field) — this keeps the selection-collapsed listener from closing the sheet over it,
   * and `holdPreview` draws our own preview mark over the range in the selection's place. */
  const holdSheetRef = useRef(false);
  const [holdPreview, setHoldPreview] = useState(false);
  const [colorSheetOpen, setColorSheetOpen] = useState(false);
  /** Icon-only Note/Tag/Share when the labelled row cannot fit on one line (narrow phone, big text). */
  const [compactActions, setCompactActions] = useState(false);
  /** Inline editing of an already-saved note listed in the verse-action sheet — the saved row stays
   * untouched until the update succeeds, so Cancel just drops the draft and a failed save keeps
   * the reader's text on screen. Mirrors the same flow in MyNotesPanel. */
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteDraft, setEditNoteDraft] = useState("");
  const [savingNoteEdit, setSavingNoteEdit] = useState(false);
  const [noteEditError, setNoteEditError] = useState<string | null>(null);
  const [newTagName, setNewTagName] = useState("");
  /** Set when the verse-selection popup's Share action is used — ShareCardModal owns its own
   * open/closed state elsewhere in the app (see ShareCardButton), but the popup here calls
   * verseCardSpec() directly instead of going through that button, so this panel renders the modal
   * itself. Kept separate from `popup` (which closes on selection change) so the modal survives that. */
  const [shareCardSpec, setShareCardSpec] = useState<ShareCardSpec | null>(null);

  // Whether the currently-loaded chapter is marked read by this account, and this account's total
  // chapters marked read so far this calendar month (visible to friends too — see chapter_reads
  // RLS). Chapter/account-scoped, so it is refetched on either change.
  //
  // This used to be reading SECONDS. It measured how long the tab sat open, which rewarded leaving
  // it open and said nothing about how much of the Bible had actually been read; a count of
  // chapters is the thing the reader is choosing to do. Null means "not known yet, or the read
  // failed" and renders nothing — 0 is a real answer and must not stand in for a failure.
  const [chapterMarkedRead, setChapterMarkedRead] = useState(false);
  const [chaptersThisMonth, setChaptersThisMonth] = useState<number | null>(null);
  /** This account's chapter_read_reset setting (see Settings) — fetched once per login, used to decide
   * whether an old chapter_reads row still counts as "read" for the checkbox above. */
  const [chapterReadReset, setChapterReadReset] = useState<Profile["chapter_read_reset"]>("never");

  /** Fire-and-forget save of the current reading position — failures are logged, not surfaced (saving shouldn't interrupt reading). */
  const saveProgress = (book: string, chapter: number, translationId: string) => {
    if (!userId) return;
    supabase
      .from("reading_progress")
      .upsert({ user_id: userId, book, chapter, translation: translationId, updated_at: new Date().toISOString() })
      .then(({ error: saveError }) => {
        if (saveError) console.error("Failed to save reading progress:", saveError.message);
      });
    saveLastPosition({ userId, book, chapter, translation: translationId });
  };

  /** Newest request wins: an answer for a chapter already left must not paint over this one. */
  const annotationRequestRef = useRef(0);
  /** Whose highlights and notes the state below holds... */
  const annotationKeyRef = useRef("");
  /** ...and the same key once the server has answered for it, which is what may be saved for offline. */
  const confirmedKeyRef = useRef<string | null>(null);

  const showAnnotations = (a: ChapterAnnotations) => {
    setHighlights(a.highlights);
    setNotes(a.notes);
    setVerseTags(a.verseTags);
  };

  /** Loads this account's highlights (translation-specific — offsets only make sense for the exact
   * text they were made against), notes, and verse tags (both shown regardless of translation) for one chapter. */
  const fetchAnnotations = async (book: string, chapter: number, translationId: string) => {
    const request = ++annotationRequestRef.current;
    const key = userId ? annotationKey(userId, book, chapter, translationId) : "";
    if (annotationKeyRef.current !== key || !userId) {
      annotationKeyRef.current = key;
      confirmedKeyRef.current = null;
      showAnnotations({ highlights: [], notes: [], verseTags: [] });
    }
    if (!userId) return;
    // The copy saved on this device shows at once (and is all there is offline); the server's answer
    // replaces it.
    let answered = false;
    void savedChapter(userId, book, chapter, translationId).then((saved) => {
      if (saved && !answered && request === annotationRequestRef.current) showAnnotations(saved);
    });
    if (!navigator.onLine) return;
    const [hlRes, notesRes, verseTagsRes] = await Promise.all([
      supabase.from("highlights").select("*").eq("user_id", userId).eq("book", book).eq("chapter", chapter).eq("translation", translationId),
      supabase.from("notes").select("*").eq("user_id", userId).eq("book", book).eq("chapter", chapter),
      supabase.from("verse_tags").select("*").eq("user_id", userId).eq("book", book).eq("chapter", chapter),
    ]);
    if (request !== annotationRequestRef.current) return;
    // A failed read keeps what is shown rather than blanking the reader's marks.
    if (hlRes.error || notesRes.error || verseTagsRes.error) return;
    answered = true;
    confirmedKeyRef.current = key;
    showAnnotations({
      highlights: (hlRes.data as Highlight[] | null) ?? [],
      notes: (notesRes.data as Note[] | null) ?? [],
      verseTags: (verseTagsRes.data as VerseTag[] | null) ?? [],
    });
  };

  /** Loads this account's full custom-tag list — not chapter-scoped, so it's fetched once per login state. */
  const fetchTags = async () => {
    if (!userId) {
      setTags([]);
      return;
    }
    let answered = false;
    void savedTags(userId).then((saved) => {
      if (saved && !answered) setTags(saved);
    });
    if (!navigator.onLine) return;
    const { data, error: tagsError } = await supabase.from("tags").select("*").eq("user_id", userId).order("name");
    if (tagsError) return;
    answered = true;
    const rows = (data as Tag[] | null) ?? [];
    setTags(rows);
    saveTags(userId, rows);
  };

  // Re-fetch highlights/notes/tags for the current chapter when login state changes (e.g. after signing in).
  useEffect(() => {
    fetchTags();
    if (currentBook && currentChapter !== null) fetchAnnotations(currentBook, currentChapter, translation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Changes made here (a new highlight, a deleted note) go into the saved copy too.
  useEffect(() => {
    if (!userId || !currentBook || currentChapter === null) return;
    if (confirmedKeyRef.current !== annotationKey(userId, currentBook, currentChapter, translation)) return;
    saveChapter(userId, currentBook, currentChapter, translation, { highlights, notes, verseTags });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlights, notes, verseTags]);

  // Back online: the server's copy replaces whatever was shown from the device.
  const wasOnlineRef = useRef(online);
  useEffect(() => {
    const returned = online && !wasOnlineRef.current;
    wasOnlineRef.current = online;
    if (!returned) return;
    fetchTags();
    if (currentBook && currentChapter !== null) {
      fetchAnnotations(currentBook, currentChapter, translation);
      fetchChapterReadState(currentBook, currentChapter);
    }
    if (userId) fetchChaptersThisMonth(userId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  // Reading-plan progress, refetched on login state changes. On login, any days checked off while
  // logged out are first merged into Supabase (best-effort) so they follow the account.
  useEffect(() => {
    if (!READING_PLANS_ENABLED) return; // Reading Plans off: no progress fetch/merge, nothing to show.
    let cancelled = false;
    (async () => {
      if (userId) await mergeLocalPlanProgress(userId, READING_PLANS.map((p) => p.id));
      const entries = await Promise.all(
        READING_PLANS.map(async (p) => [p.id, await fetchPlanProgress(userId, p.id)] as const)
      );
      if (!cancelled) setPlanProgress(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  /** Optimistic toggle of one plan day's checkmark — the persistence layer (localStorage always,
   * Supabase when logged in) is fire-and-forget, same as saveProgress above. */
  const handleTogglePlanDay = (planId: string, dayNumber: number) => {
    const wasDone = (planProgress[planId] ?? []).includes(dayNumber);
    setPlanProgress((prev) => {
      const days = prev[planId] ?? [];
      return { ...prev, [planId]: wasDone ? days.filter((d) => d !== dayNumber) : [...days, dayNumber] };
    });
    setPlanDayDone(userId, planId, dayNumber, !wasDone);
    // Only the checking-off direction, and only the plan's own id (a fixed key from
    // data/readingPlans.ts) — never which day or which passage.
    if (!wasDone) track("plan.day_done", { plan: planId });
  };

  /** Opening a plan day drives the normal go-to-reference path (chapter load + verse scroll/flash),
   * and focuses the day's place on the map when the plan ties one to it — via the plan-day variants,
   * which on mobile keep the reader on the Bible tab so the passage (the tap's primary intent) shows. */
  const handleSelectPlanDay = (_plan: ReadingPlan, day: ReadingPlanDay) => {
    setShowPlans(false);
    loadReference(formatPlanDayReference(day), translation);
    if (day.locationId) onPlanDaySelectLocation(day.locationId);
    else if (day.poiId) onPlanDaySelectPoi(day.poiId);
  };

  const openPlansView = (planId: string | null) => {
    if (!READING_PLANS_ENABLED) return;
    // Reading plans keep progress, so they need an account (Robbie, 2026-12-04).
    if (!userId) {
      askForAccount(GUEST_PROMPTS.readingPlan);
      return;
    }
    track("plan.open", planId ? { plan: planId } : undefined);
    setOpenPlanId(planId);
    setShowPlans(true);
    setShowIntro(false);
  };

  // External request to open Reading Plans (mobile "More" sheet, desktop account menu) — resumes
  // whichever plan was last open, same as re-tapping the old toolbar chip.
  useEffect(() => {
    if (openReadingPlansRequest === undefined) return;
    openPlansView(openPlanId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openReadingPlansRequest]);

  // External request to open a specific book's Introduction (Timeline's Books-of-the-Bible band).
  useEffect(() => {
    if (!openBookIntroRequest) return;
    setCurrentBook(openBookIntroRequest.book);
    setShowIntro(true);
    setShowPlans(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openBookIntroRequest]);

  // Fetched once per login — governs whether an old chapter_reads row still counts below.
  useEffect(() => {
    if (!userId) {
      setChapterReadReset("never");
      return;
    }
    supabase
      .from("profiles")
      .select("chapter_read_reset")
      .eq("id", userId)
      .single()
      .then(({ data }) => {
        setChapterReadReset((data as { chapter_read_reset: Profile["chapter_read_reset"] } | null)?.chapter_read_reset ?? "never");
      });
  }, [userId]);

  /** Whether this exact chapter has already been marked read (and not yet aged past this account's
   * reset window), for the "Mark chapter as read" checkbox. */
  const fetchChapterReadState = async (book: string, chapter: number) => {
    if (!userId || !navigator.onLine) {
      setChapterMarkedRead(false);
      return;
    }
    let query = supabase.from("chapter_reads").select("book").eq("user_id", userId).eq("book", book).eq("chapter", chapter);
    const cutoff = chapterReadCutoff(chapterReadReset);
    if (cutoff) query = query.gte("read_at", cutoff);
    const { data } = await query.maybeSingle();
    setChapterMarkedRead(!!data);
  };

  useEffect(() => {
    if (currentBook && currentChapter !== null) fetchChapterReadState(currentBook, currentChapter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, currentBook, currentChapter, chapterReadReset]);

  const handleToggleChapterRead = async () => {
    if (!userId || !currentBook || currentChapter === null) return;
    const next = !chapterMarkedRead;
    if (next) track("bible.chapter_read");
    setChapterMarkedRead(next); // optimistic — this is a personal checklist, not worth a loading state
    if (next) {
      // Upsert, not insert — re-checking a chapter that's already read but aged past the reset window
      // (row still exists, just too old to count) must refresh read_at rather than hit a duplicate key.
      await supabase
        .from("chapter_reads")
        .upsert({ user_id: userId, book: currentBook, chapter: currentChapter, read_at: new Date().toISOString() });
    } else {
      await supabase.from("chapter_reads").delete().eq("user_id", userId).eq("book", currentBook).eq("chapter", currentChapter);
    }
    // Re-count rather than adding or subtracting one: ticking a chapter that was already read
    // months ago moves its read_at into this month (the upsert above), which changes the total by
    // one — but unticking a chapter read in a PREVIOUS month changes it by nothing at all. Asking
    // the database is one cheap indexed count and is right in every case.
    fetchChaptersThisMonth(userId);
  };

  const fetchChaptersThisMonth = async (forUserId: string) => {
    try {
      setChaptersThisMonth(await chaptersReadThisMonth(forUserId));
    } catch {
      // Stay null (shows nothing) rather than claim zero chapters read.
      setChaptersThisMonth(null);
    }
  };

  useEffect(() => {
    if (userId) fetchChaptersThisMonth(userId);
    else setChaptersThisMonth(null);
  }, [userId]);

  // Reading-time heartbeat — tracks real elapsed foreground time via Date.now() deltas (not fixed-size
  // ticks), so a reading session shorter than one flush interval still gets credited instead of being
  // silently lost. Flushes periodically through the normal Supabase client while the tab stays open,
  // and immediately through a keepalive-fetch fallback (flushReadingTimeReliably) whenever the page
  // might be about to close or reload — a tab switch, the app backgrounding, or a PWA update swapping
  // in a new build — since a plain fetch can be cancelled mid-flight during teardown but a keepalive
  // one is guaranteed to still be sent.
  useEffect(() => {
    if (!userId || !passage || hidden) return;
    const FLUSH_INTERVAL_MS = 15000;
    let visibleSince = document.visibilityState === "visible" ? Date.now() : null;

    const flush = (reliable: boolean) => {
      if (visibleSince === null) return;
      const elapsed = Math.round((Date.now() - visibleSince) / 1000);
      visibleSince = Date.now();
      if (elapsed < 1) return;
      if (reliable) flushReadingTimeReliably(elapsed);
      else supabase.rpc("increment_reading_time", { p_seconds: elapsed });
      // Nothing on screen to update any more. Reading time is still RECORDED — other screens and
      // any future report can still use it — it simply is not the number shown at the top of a
      // chapter, which now counts chapters read this month instead.
    };

    const interval = window.setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flush(true);
        visibleSince = null;
      } else {
        visibleSince = Date.now();
      }
    };
    const handlePageHide = () => flush(true);

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide);
      flush(true); // e.g. navigating to a different chapter — shouldn't lose whatever had accrued
    };
  }, [userId, passage, hidden]);

  // A stray popup from the previous chapter/tab makes no sense once either changes.
  useEffect(() => {
    setPopup(null);
  }, [currentBook, currentChapter, hidden]);

  // --- Chapter audio (human-narrated WEB recording — see src/lib/chapterAudio.ts) ---

  /** What the Listen button says, driven by the element's own events rather than by intent, so the
   * label can never claim playback the browser isn't doing. "idle" covers both never-started and
   * paused — in both, one press starts audio, which is all the button needs to know. */
  const [audioState, setAudioState] = useState<"idle" | "loading" | "playing">("idle");
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  /** Whether the reader has actually asked to hear this chapter. A media element that fails while
   * nobody asked it to play should say nothing — the failure notice is an answer to a press, and
   * without this a bad chapter file would put an error under the toolbar of a reader who was only
   * reading. */
  const [audioAsked, setAudioAsked] = useState(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  /** True while the reader is actually listening (play/pause events) — a chapter change mid-
   * playback (manual nav or auto-advance) then continues seamlessly into the new chapter, while
   * navigating with the player paused stays paused. */
  const isPlayingRef = useRef(false);
  /** One-shot autoplay intents: pressing Listen, and auto-advance after a chapter ends. */
  const shouldAutoplayRef = useRef(false);
  /** True from the moment a chapter turn asks the player to keep going until it actually does.
   * Swapping the src runs the media load algorithm, which fires a `pause` the reader did not ask
   * for; without this guard that stray event flips the button back to "Listen" a beat before the
   * next chapter starts playing. Real pauses (a press, a headphone unplug, an incoming call) all
   * arrive with this false, and must still be believed. */
  const continuingRef = useRef(false);
  /** Guards the error handler so the eBible.org fallback is tried at most once per chapter. */
  const triedFallbackRef = useRef(false);
  /** Mirrors the chapter currently shown, for async audio callbacks to detect navigation —
   * comparing against the book/chapter state captured in the same closure is always true. */
  const audioChapterRef = useRef<{ book: string; chapter: number } | null>(null);
  useEffect(() => {
    audioChapterRef.current =
      currentBook !== null && currentChapter !== null ? { book: currentBook, chapter: currentChapter } : null;
  }, [currentBook, currentChapter]);

  /** Publishes the chapter on screen for the issue reporter, so a report filed from the reader
   * carries `target_kind: 'scripture'` and the reference rather than just "the Bible panel".
   *
   * Written imperatively into a module singleton instead of being lifted into App as state — see
   * the reasoning in lib/reportContext.ts. In short: App does not otherwise re-render on a chapter
   * turn, and making it do so would repaint the map, the timeline and every other panel to serve a
   * form that is not on screen. The second effect clears it on unmount so a chapter this panel is
   * no longer showing can never be attached to a later report. */
  useEffect(() => {
    setActiveScripture(
      currentBook !== null && currentChapter !== null ? { book: currentBook, chapter: currentChapter } : null
    );
  }, [currentBook, currentChapter]);
  useEffect(() => () => setActiveScripture(null), []);

  const audioEligible = translation === "web" && !!passage && !!currentBook && currentChapter !== null;

  // Point the hidden player at the current chapter's primary URL. Note what is NOT in the
  // condition: whether the reader is listening. The element is mounted (at preload="none", so it
  // costs no bytes) for every WEB chapter, playing or not, so that the first press of Listen can
  // call play() synchronously inside the click handler — iOS Safari only honours playback started
  // that way, and the user-activation token does not survive a round trip through a React effect.
  // Losing eligibility (switching off WEB, leaving the chapter) unmounts it, which is what stops
  // playback.
  useEffect(() => {
    if (!audioEligible || !currentBook || currentChapter === null) {
      setAudioSrc(null);
      setAudioError(null);
      setAudioAsked(false);
      isPlayingRef.current = false;
      shouldAutoplayRef.current = false;
      continuingRef.current = false;
      setAudioState("idle");
      return;
    }
    triedFallbackRef.current = false;
    setAudioError(null);
    // A new chapter is only "asked for" if the reader is still mid-listen — a chapter they merely
    // turned to has not asked for narration, and must not be told the narration failed.
    setAudioAsked(shouldAutoplayRef.current || isPlayingRef.current);
    setAudioSrc(chapterAudioUrl(currentBook, currentChapter));
  }, [audioEligible, currentBook, currentChapter]);

  // Continue playback across a src swap when the reader was (or asked to be) listening — this is
  // what carries a chapter turn, an auto-advance and the eBible.org fallback into the new file.
  useEffect(() => {
    if (!audioSrc) return;
    if (shouldAutoplayRef.current || isPlayingRef.current) {
      shouldAutoplayRef.current = false;
      continuingRef.current = true;
      setAudioState("loading");
      audioElRef.current?.play().catch(() => {
        // Autoplay was refused (no user activation — a chapter turn is not a gesture iOS counts).
        // Say so on the button rather than leaving it reading "Pause" over silence.
        continuingRef.current = false;
        isPlayingRef.current = false;
        setAudioState("idle");
      });
    }
  }, [audioSrc]);

  /** The Listen button IS the transport now — press to start, press again to pause. Buffering
   * counts as "stop it" too: a reader who presses again while it spins wants out, not a queue. */
  const handleListenPress = () => {
    const el = audioElRef.current;
    if (audioState === "idle" && !navigator.onLine) {
      setAudioAsked(true);
      setAudioError("Narration needs a connection.");
      return;
    }
    if (audioState !== "idle") {
      shouldAutoplayRef.current = false;
      continuingRef.current = false;
      isPlayingRef.current = false;
      setAudioAsked(false); // stop asking, so a late error from the attempt just abandoned is silent
      el?.pause();
      setAudioState("idle");
      return;
    }
    if (!el) return;
    setAudioAsked(true);
    if (audioError) {
      // The last attempt failed. Start the ladder again from the TOP — archive.org first, then the
      // eBible.org fallback — rather than leaving the reader tapping a button that does nothing.
      // Rewinding to the primary URL is what makes the retry a real retry: a failed attempt leaves
      // the element pointed at the fallback, and re-resolving from there yields the same URL, which
      // React sees as no change at all (see the matching guard in handleAudioError).
      setAudioError(null);
      triedFallbackRef.current = false;
      const primary =
        currentBook && currentChapter !== null ? chapterAudioUrl(currentBook, currentChapter) : null;
      if (primary && primary !== audioSrc) {
        // The element is parked on the fallback. Hand the retry to the src-change effect — the same
        // path the fallback swap already takes — instead of setting src here and calling play():
        // React writes the src attribute again on the next commit, which restarts the load and
        // aborts the play() we just issued. Verified: doing it imperatively leaves it paused.
        shouldAutoplayRef.current = true;
        setAudioState("loading");
        setAudioSrc(primary);
        return;
      }
      el.load();
    }
    setAudioState("loading");
    // Synchronous, inside the gesture — see the mounting note on the effect above.
    el.play().catch(() => {
      isPlayingRef.current = false;
      setAudioState("idle");
    });
  };

  /** Primary URL failed — swap in the pre-scraped eBible.org fallback once, then give up gently. */
  const handleAudioError = () => {
    if (!audioSrc || !currentBook || currentChapter === null) return;
    if (triedFallbackRef.current) {
      setAudioError("Couldn't load audio for this chapter — try again later.");
      continuingRef.current = false;
      isPlayingRef.current = false;
      setAudioState("idle");
      return;
    }
    triedFallbackRef.current = true;
    const book = currentBook;
    const chapter = currentChapter;
    // Carry the listening intent across the swap. A failure mid-run leaves isPlayingRef true and
    // resumes on its own, but a failure on the reader's very FIRST press never set it — and with
    // the player bar gone there is no second control to press, so the fallback would load
    // perfectly and then just sit there. Verified: without this line, an unreachable archive.org
    // leaves the button reading "Listen" over a fully buffered eBible.org file.
    if (audioAsked) {
      shouldAutoplayRef.current = true;
      setAudioState("loading");
    }
    fallbackChapterAudioUrl(book, chapter).then((url) => {
      // The reader may have navigated while the manifest loaded — the ref (unlike the state this
      // closure captured) reflects the chapter shown *now*, so bail out when it has moved on.
      const shown = audioChapterRef.current;
      if (!shown || shown.book !== book || shown.chapter !== chapter) return;
      // `url === audioSrc` means the element is ALREADY on the file we were about to swap to — the
      // fallback is what just failed. Setting the same state value re-renders nothing, so the
      // src-change effect never re-runs and the button would sit on "Loading…" for ever. There is
      // no rung left below this one, so give up here instead.
      if (url && url !== audioSrc) setAudioSrc(url);
      else {
        setAudioError("Couldn't load audio for this chapter — try again later.");
        shouldAutoplayRef.current = false;
        continuingRef.current = false;
        isPlayingRef.current = false;
        setAudioState("idle");
      }
    });
  };

  /** Auto-advance: a finished chapter rolls into the next one, navigating the reader with it
   * (same path as the Next Chapter button, so progress saving etc. all still apply). */
  const handleAudioEnded = () => {
    isPlayingRef.current = false;
    if (atBibleEnd()) {
      // Revelation 22 — nothing left to roll into, so the run really is over and the button has to
      // stop offering to pause silence.
      continuingRef.current = false;
      setAudioState("idle");
      return;
    }
    shouldAutoplayRef.current = true;
    continuingRef.current = true;
    setAudioState("loading");
    goToChapter(1);
  };

  /** Loads a whole chapter. Returns whether it succeeded, without touching `error` — callers decide how to surface a failure. */
  const loadChapter = async (book: string, chapter: number, translationId: string): Promise<boolean> => {
    if (chapter < 1) return false;
    loadedTranslationRef.current = translationId;
    wantedChapterRef.current = { book, chapter };
    setLoading(true);
    try {
      const lastVerse = chapter === 1 ? SINGLE_CHAPTER_BOOK_LAST_VERSE[book] : undefined;
      const ref = lastVerse ? `${book} 1:1-${lastVerse}` : `${book} ${chapter}`;
      // The network call itself lives in lib/biblePassage so the sermon-notes scripture picker makes
      // the same request rather than a second, subtly different one. Everything below it — progress,
      // annotations, the heading — is this panel's own business and stays here.
      const data = await fetchPassage(ref, translationId);
      setPassage({
        // The explicit "1:1-25" verse-range workaround above makes the API echo back a verbose
        // reference (e.g. "Philemon 1:1-25") — show the plain "Philemon 1" chapter heading instead.
        reference: lastVerse ? `${book} ${chapter}` : data.reference,
        verses: data.verses,
        translationName: data.translationName,
        translationId,
      });
      setCurrentBook(book);
      setCurrentChapter(chapter);
      setError(null);
      setBoundaryMessage(null);
      saveProgress(book, chapter, translationId);
      fetchAnnotations(book, chapter, translationId);
      return true;
    } catch {
      return false;
    } finally {
      setLoading(false);
    }
  };

  /** Loads the full chapter containing any reference typed elsewhere in the app (e.g. a verse link),
   * then scrolls to the specific verse when the reference names one (e.g. "Matthew 21:10"). */
  const loadReference = async (rawRef: string, translationId: string) => {
    const trimmed = rawRef.trim();
    if (!trimmed) return;
    setShowIntro(false);
    setShowPlans(false);
    setError(null);
    setBoundaryMessage(null);
    const parsed = parseBookChapter(trimmed);
    const ok = parsed ? await loadChapter(parsed.book, parsed.chapter, translationId) : false;
    if (!ok) {
      setError(
        !navigator.onLine && parsed
          ? offlineMessage(translationId)
          : 'Couldn\'t load that passage. Try a format like "John 3:16" or "Acts 18".'
      );
    } else if (parsed?.verse) {
      setPendingScrollVerse(parsed.verse);
    }
  };

  useEffect(() => {
    if (reference) {
      // restoreTranslation arrives once, asynchronously, when a saved position is fetched after
      // login — apply it for this load instead of whatever the (still-default) translation state is.
      const effectiveTranslation = restoreTranslation ?? translation;
      // An explicit saved Bible-version preference wins over the last-read position's translation.
      const effective = getStoredTranslation() ?? effectiveTranslation;
      if (restoreTranslation && getStoredTranslation() === null) setTranslation(restoreTranslation);
      loadReference(reference, effective);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, referenceNonce, restoreTranslation]);

  // Scroll to a verse once its chapter has finished loading and rendering (used after jumping in
  // from a keyword search result or a "Book 3:16"-style reference, which lands on a specific verse
  // within a whole new chapter), and flash that verse so the eye finds it without hunting.
  //
  // The lookup is deliberately NOT `verseRefs.current[n]?.scrollIntoView(...)`. Written that way it
  // is a scroll that can decline to happen and say nothing, and that is exactly the shape of bug
  // this reading pane is worst at surfacing — the flash still fires, so it looks like the jump
  // worked while the reader is left at verse 1. A missing entry here means either a verse number
  // past the end of the chapter (a bad deep link, a search index out of step with the translation)
  // or a genuine ordering fault, and both are worth a line in the console rather than silence.
  //
  // verseRefs is keyed by verse number alone and is never cleared, so it can still hold entries
  // from the chapter before this one — but React nulls a ref when its element unmounts, so a verse
  // the current chapter does not have reads as null and is caught by the same check.
  useEffect(() => {
    if (pendingScrollVerse === null || !passage) return;
    const target = verseRefs.current[pendingScrollVerse];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      console.warn(
        `[BiblePanel] Can't scroll to verse ${pendingScrollVerse} of ${passage.reference}: no element is ` +
          `registered for it. Verses rendered: ${passage.verses.length}.`
      );
    }
    setFlashVerse(pendingScrollVerse);
    setPendingScrollVerse(null);
  }, [passage, pendingScrollVerse]);

  // The flash is one-shot — drop the class once the CSS animation has had time to finish, so a
  // later unrelated re-render doesn't replay it.
  useEffect(() => {
    if (flashVerse === null) return;
    const timeout = window.setTimeout(() => setFlashVerse(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [flashVerse]);

  /** Locates which verse a selection boundary point falls in and its character offset within that
   * verse's text. A point can land either inside the verse's own text span (the common case) or inside
   * the verse-number superscript that precedes it (e.g. a drag that starts right at the start of a
   * line easily catches the number first) — the latter isn't part of any textRefs entry, so it's
   * treated as offset 0 of that same verse's text, the natural interpretation of "started here." */
  const findVerseAndOffset = (node: Node, offset: number): { verse: number; offset: number } | null => {
    const textEntry = Object.entries(textRefs.current).find(([, el]) => el && el.contains(node));
    if (textEntry && textEntry[1]) {
      return { verse: Number(textEntry[0]), offset: getTextOffsetInRoot(textEntry[1], node, offset) };
    }
    const pEntry = Object.entries(verseRefs.current).find(([, el]) => el && el.contains(node));
    if (pEntry && pEntry[1]) {
      return { verse: Number(pEntry[0]), offset: 0 };
    }
    return null;
  };

  /** Reads the current native selection, if it's a valid non-empty range entirely within verse text,
   * as a normalized (start before end) start/end verse+offset pair. */
  const readSelectionRange = (): { startVerse: number; startOffset: number; endVerse: number; endOffset: number } | null => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const start = findVerseAndOffset(range.startContainer, range.startOffset);
    const end = findVerseAndOffset(range.endContainer, range.endOffset);
    if (!start || !end) return null;
    let startVerse = start.verse;
    let endVerse = end.verse;
    let startOffset = start.offset;
    let endOffset = end.offset;
    if (startVerse > endVerse || (startVerse === endVerse && startOffset > endOffset)) {
      [startVerse, endVerse] = [endVerse, startVerse];
      [startOffset, endOffset] = [endOffset, startOffset];
    }
    if (startVerse === endVerse && startOffset === endOffset) return null;
    return { startVerse, startOffset, endVerse, endOffset };
  };

  // Calling removeAllRanges() ourselves (below) asynchronously fires its own selectionchange event —
  // this flag tells that self-inflicted event to skip nulling the popup we just set, instead of only
  // reacting to selectionchange events caused by the user actually changing their selection.
  const suppressSelectionClearRef = useRef(false);

  // Closes the action sheet if the selection is cleared (e.g. tapping/clicking elsewhere). Deliberately
  // does NOT show the sheet while a selection is still growing — showing it live, mid-drag, put a large
  // DOM element right where the next verse would be, which blocked the browser's own drag-to-extend
  // gesture from ever reaching it (you'd drag onto the sheet instead of onto verse text). The sheet only
  // appears once the gesture finishes (see the mouseup/touchend handlers below), well clear of the drag.
  useEffect(() => {
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount > 0) return;
      if (suppressSelectionClearRef.current) {
        suppressSelectionClearRef.current = false;
        return;
      }
      if (holdSheetRef.current) return;
      // Only a sheet opened *by* a selection closes with it — one opened by tapping an existing
      // highlight or a verse's note/tag indicator has no selection behind it to lose.
      setPopup((p) => (p?.kind === "verse-actions" && p.openedBySelection ? null : p));
    };
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => document.removeEventListener("selectionchange", handleSelectionChange);
  }, []);

  // Mouse drag-selection path (desktop): show the sheet once the drag finishes, not while it's ongoing
  // (same reasoning as the touch path below — and mirrors how the browser's own selection UI behaves,
  // only settling once you release the mouse button).
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      // A mouseup on the sheet itself (e.g. clicking a highlight color) still sees the old selection
      // still technically live in the DOM — without this guard, that reconstructs a brand-new
      // sheet right on top of the one handleApplyHighlightColor just updated, silently dropping its
      // highlightId and causing the next color tap to insert a duplicate, overlapping highlight
      // instead of re-colouring the one already there.
      if ((e.target as HTMLElement | null)?.closest(".verse-sheet")) return;
      const result = readSelectionRange();
      if (!result) return;
      holdSheetRef.current = false;
      setHoldPreview(false);
      setPopup({ kind: "verse-actions", ...result, openedBySelection: true, highlightId: enclosingHighlightId(result) });
    };
    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, []);

  // The instant a touch ends, clear whatever native selection exists and swap in our own preview mark
  // in its place — iOS only shows its Copy/Look Up menu once a selection has "settled," so clearing it
  // immediately on lift-off leaves nothing for that menu to attach to. Doing this only on touchend (not
  // during the drag) lets the normal long-press-and-drag gesture work exactly like it does everywhere
  // else; this listener never fires from mouse input, so desktop is unaffected.
  useEffect(() => {
    const handleTouchEnd = () => {
      const result = readSelectionRange();
      if (!result) return;
      suppressSelectionClearRef.current = true;
      window.getSelection()?.removeAllRanges();
      // iOS can put a long-press selection back after this handler has cleared it, leaving its blue
      // grips (and menu) over the sheet. Clear again once the gesture has finished with it.
      for (const delay of [0, 350]) {
        window.setTimeout(() => {
          if (holdSheetRef.current) window.getSelection()?.removeAllRanges();
        }, delay);
      }
      holdSheetRef.current = false;
      setHoldPreview(false);
      setPopup({
        kind: "verse-actions",
        ...result,
        viaTouch: true,
        openedBySelection: true,
        highlightId: enclosingHighlightId(result),
      });
    };
    document.addEventListener("touchend", handleTouchEnd);
    return () => document.removeEventListener("touchend", handleTouchEnd);
  }, []);

  /** The id of an existing highlight that fully CONTAINS `range`, if any — so selecting (or tapping)
   * text inside something already highlighted opens the sheet with that colour showing as active,
   * ready to be changed or removed. Deliberately "contains" rather than "overlaps": a fresh selection
   * that merely brushes a smaller existing highlight should get its own new highlight, not silently
   * re-colour and shrink to that other one. */
  const enclosingHighlightId = (range: VerseRange): string | undefined =>
    highlightsRef.current.find(
      (h) =>
        comparePosition(h.start_verse, h.start_offset, range.startVerse, range.startOffset) <= 0 &&
        comparePosition(h.end_verse, h.end_offset, range.endVerse, range.endOffset) >= 0
    )?.id;

  const closePopup = () => {
    window.getSelection()?.removeAllRanges();
    setNoteDraft("");
    setInlineNoteDraft("");
    setNewTagName("");
    setColorSheetOpen(false);
    holdSheetRef.current = false;
    setHoldPreview(false);
    setPopup(null);
  };

  /** Takes the sheet's range off the native selection and onto our own preview mark, because focus is
   * about to move into a field (the inline note box or the Colors sheet) and a focused field collapses
   * the native selection — which would otherwise close the sheet and un-mark the verse. */
  const holdSelectionForSheet = () => {
    holdSheetRef.current = true;
    window.getSelection()?.removeAllRanges();
    setHoldPreview(true);
  };

  // While the hold is on, a press anywhere outside the sheet (and the Colors sheet) dismisses a sheet
  // that was opened by a selection — the job the collapsing selection normally does, which the hold
  // has switched off.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!holdSheetRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest(".verse-sheet, .hl-colors-backdrop, .share-modal-overlay")) return;
      holdSheetRef.current = false;
      setHoldPreview(false);
      setPopup((p) => (p?.kind === "verse-actions" && p.openedBySelection ? null : p));
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  // The hold only makes sense while a verse-actions sheet is up.
  useEffect(() => {
    if (popup?.kind !== "verse-actions") {
      holdSheetRef.current = false;
      setHoldPreview(false);
      setColorSheetOpen(false);
    }
  }, [popup?.kind]);

  // Escape dismisses the sheet, the way anything modal-shaped is expected to on a keyboard. From the
  // note composer or the tag picker it mirrors their own Cancel/Done — back to the sheet they were
  // opened from — rather than throwing an in-progress draft and the sheet away in one keystroke.
  useEffect(() => {
    if (!popup) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if ((popup.kind === "note-editor" || popup.kind === "tag-picker") && popup.returnTo) {
        setPopup(popup.returnTo);
        return;
      }
      closePopup();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [popup]);

  /** Writes a highlight of `color` over `range`, re-colouring `existingId` in place when one is
   * already there. Returns the row now on screen, or null if the write failed.
   *
   * Re-colouring is a real UPDATE (sql/016 added the "update own highlights" RLS policy — the table
   * previously had only select/insert/delete, which is why this used to be a delete-then-insert).
   * Keeping the row id stable matters: the drag handles, the sheet's own highlightId, and the note
   * auto-highlight path all hold onto it. `.select().single()` is the safety check — an RLS refusal
   * comes back as zero rows rather than an error, so a highlight belonging to someone else can never
   * silently appear to have changed. */
  const writeHighlight = async (
    range: VerseRange,
    color: HighlightColor,
    existingId?: string
  ): Promise<Highlight | null> => {
    if (!userId || !currentBook || currentChapter === null) return null;
    // A custom colour is a "#rrggbb@NN" string in the same text column. If the database ever refuses
    // it (a CHECK/enum added later, or an old schema), fall back to the nearest legacy name so the
    // reader still gets a highlight rather than nothing.
    const attempts: HighlightColor[] = isCustomHighlight(color) ? [color, nearestNamedColor(color)] : [color];
    if (existingId) {
      for (const attempt of attempts) {
        const { data, error: updateError } = await supabase
          .from("highlights")
          .update({ color: attempt })
          .eq("id", existingId)
          .select()
          .single();
        if (updateError || !data) {
          console.error("Failed to recolor highlight:", updateError?.message ?? "no rows updated");
          continue;
        }
        const updated = data as Highlight;
        setHighlights((hs) => hs.map((h) => (h.id === updated.id ? updated : h)));
        return updated;
      }
      showSaveFailed("Your highlight colour");
      return null;
    }
    track("highlight.create", { color: isCustomHighlight(color) ? "custom" : color });
    for (const attempt of attempts) {
      const { data, error: hlError } = await supabase
        .from("highlights")
        .insert({
          user_id: userId,
          book: currentBook,
          chapter: currentChapter,
          start_verse: range.startVerse,
          end_verse: range.endVerse,
          translation,
          start_offset: range.startOffset,
          end_offset: range.endOffset,
          color: attempt,
        })
        .select()
        .single();
      if (hlError || !data) {
        console.error("Failed to create highlight:", hlError?.message ?? "no rows inserted");
        continue;
      }
      const inserted = data as Highlight;
      setHighlights((hs) => [...hs, inserted]);
      return inserted;
    }
    showSaveFailed("Your highlight");
    return null;
  };

  /** The single swatch control behind the owner's items 2 and 4: one tap applies, changes, or removes.
   * Tapping the colour that's already on the range (the swatch drawn with the ✕ through it) removes
   * the highlight; tapping any other swatch applies or re-colours. The sheet deliberately stays open
   * either way, so Note/Tag/Share can follow on the same passage without re-selecting it. */
  const handleApplyHighlightColor = async (color: HighlightColor) => {
    if (!popup || popup.kind !== "verse-actions" || !userId) return;
    const range: VerseRange = {
      startVerse: popup.startVerse,
      startOffset: popup.startOffset,
      endVerse: popup.endVerse,
      endOffset: popup.endOffset,
    };
    const existing = popup.highlightId ? highlights.find((h) => h.id === popup.highlightId) : undefined;
    if (existing && sameHighlightColor(existing.color, color)) {
      await handleRemoveHighlight(existing.id);
      return;
    }
    const saved = await writeHighlight(range, color, existing?.id);
    if (saved) setPopup((p) => (p?.kind === "verse-actions" ? { ...p, highlightId: saved.id } : p));
  };

  /** "Highlight" in the Colors sheet: applies (or re-colours) the chosen custom colour on the sheet's
   * range, then closes the Colors sheet. Unlike a swatch tap it never toggles the highlight off. */
  const handleApplyCustomColor = async (color: string) => {
    if (!popup || popup.kind !== "verse-actions" || !userId) return;
    const range: VerseRange = {
      startVerse: popup.startVerse,
      startOffset: popup.startOffset,
      endVerse: popup.endVerse,
      endOffset: popup.endOffset,
    };
    const existing = popup.highlightId ? highlights.find((h) => h.id === popup.highlightId) : undefined;
    const saved = await writeHighlight(range, color as HighlightColor, existing?.id);
    if (saved) setPopup((p) => (p?.kind === "verse-actions" ? { ...p, highlightId: saved.id } : p));
    setColorSheetOpen(false);
  };

  /** Removes one highlight and leaves the sheet open showing the (now unhighlighted) range, so the
   * swatch row goes back to "none active" instead of the sheet vanishing out from under the tap. */
  const handleRemoveHighlight = async (highlightId: string) => {
    const { error: deleteError } = await supabase.from("highlights").delete().eq("id", highlightId);
    if (deleteError) {
      console.error("Failed to remove highlight:", deleteError.message);
      return;
    }
    setHighlights((hs) => hs.filter((h) => h.id !== highlightId));
    setPopup((p) => (p?.kind === "verse-actions" && p.highlightId === highlightId ? { ...p, highlightId: undefined } : p));
  };

  /** Reconstructs the exact quoted text for a (possibly multi-verse) selection from the loaded passage. */
  const buildQuotedText = (startVerse: number, startOffset: number, endVerse: number, endOffset: number): string => {
    if (!passage) return "";
    return passage.verses
      .filter((v) => v.verse >= startVerse && v.verse <= endVerse)
      .map((v) => {
        const text = v.text.trim();
        const from = v.verse === startVerse ? startOffset : 0;
        const to = v.verse === endVerse ? endOffset : text.length;
        return text.slice(from, to);
      })
      .join(" ");
  };

  /** Opens the share editor for the current selection. Selection values are read up front — on
   * desktop the click itself collapses the native selection and closes the sheet (see the
   * selectionchange handler), so this can't wait and re-read `popup` later. Works signed out too:
   * sharing needs no account. */
  const handleShareVerseCard = () => {
    if (!popup || popup.kind !== "verse-actions" || !currentBook || currentChapter === null) return;
    const { startVerse, startOffset, endVerse, endOffset } = popup;
    const text = buildQuotedText(startVerse, startOffset, endVerse, endOffset);
    const reference = `${currentBook} ${currentChapter}:${startVerse}${endVerse !== startVerse ? `-${endVerse}` : ""}`;
    // The card KIND only — never the reference or the verse text it renders.
    track("share.card", { kind: "verse" });
    setShareCardSpec(verseCardSpec(reference, text));
  };

  /** Opens the note composer over the sheet's current range. Carries the sheet forward as `returnTo`
   * so Save/Cancel lands back on it (now listing the new note) rather than dismissing everything, and
   * seeds the auto-highlight colour from whatever is already on the range — so adding a note to
   * already-highlighted text keeps that colour instead of silently repainting it. */
  const buildNoteEditor = (from: VerseActionsPopup): NoteEditorPopup => {
    const quotedText = buildQuotedText(from.startVerse, from.startOffset, from.endVerse, from.endOffset);
    const existing = from.highlightId ? highlights.find((h) => h.id === from.highlightId) : undefined;
    return {
      kind: "note-editor",
      startVerse: from.startVerse,
      startOffset: from.startOffset,
      endVerse: from.endVerse,
      endOffset: from.endOffset,
      quotedText,
      highlightColor: existing?.color ?? DEFAULT_NOTE_HIGHLIGHT_COLOR,
      highlightId: existing?.id,
      returnTo: from,
    };
  };

  const handleOpenNoteEditor = () => {
    if (!popup || popup.kind !== "verse-actions") return;
    setNoteDraft("");
    setPopup(buildNoteEditor(popup));
  };

  // A journal request arrives together with (or just before) the chapter load it triggered, so it's
  // remembered here until that chapter is actually the one on screen — the composer can only anchor
  // to verses of the currently-loaded passage.
  const pendingJournalRef = useRef<{ reference: string; prompt: string } | null>(null);
  useEffect(() => {
    if (journalRequest) pendingJournalRef.current = { reference: journalRequest.reference, prompt: journalRequest.prompt };
  }, [journalRequest]);

  // Opens the note composer for a pending journal request once its chapter has landed — anchored to
  // the reference's first verse (or the chapter's first when the reference names none), exactly as
  // if that whole verse had been selected and "Note" tapped, with the prompt quoted into the
  // draft. Declared after the chapter-change popup-clearing effect above so that in the commit where
  // the requested chapter arrives, the clear runs first and this open wins.
  useEffect(() => {
    const pending = pendingJournalRef.current;
    if (!pending || !passage || !currentBook || currentChapter === null || loading || !userId) return;
    const parsed = parseBookChapter(pending.reference);
    if (!parsed || parsed.book.toLowerCase() !== currentBook.toLowerCase() || parsed.chapter !== currentChapter) return;
    pendingJournalRef.current = null;
    const verseNum = parsed.verse ?? passage.verses[0]?.verse ?? 1;
    const verseText = passage.verses.find((v) => v.verse === verseNum)?.text.trim() ?? "";
    setNoteDraft(`Prompt: ${pending.prompt}\n\n`);
    const range: VerseRange = { startVerse: verseNum, startOffset: 0, endVerse: verseNum, endOffset: verseText.length };
    const existing = highlightsRef.current.find(
      (h) =>
        comparePosition(h.start_verse, h.start_offset, range.startVerse, range.startOffset) <= 0 &&
        comparePosition(h.end_verse, h.end_offset, range.endVerse, range.endOffset) >= 0
    );
    setPopup({
      kind: "note-editor",
      ...range,
      quotedText: verseText,
      highlightColor: existing?.color ?? DEFAULT_NOTE_HIGHLIGHT_COLOR,
      highlightId: existing?.id,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passage, currentBook, currentChapter, loading, userId]);

  /** Saves a new note AND (owner's item 3) highlights the text it's about, in the colour chosen in
   * the composer — re-colouring the highlight already on the range rather than stacking a second one.
   * The note is written first: if the highlight write fails the reader still has their note, whereas
   * the reverse would leave a mark with nothing behind it. Lands back on the action sheet (now
   * listing the note, with its colour showing as active) instead of dismissing outright. */
  const handleSaveNote = async () => {
    if (!popup || popup.kind !== "note-editor") return;
    await persistNote(popup, noteDraft);
  };

  /** The one place a verse note is written — the full note editor's Save and the inline "Add a note..."
   * box in the sheet both end here, so they can never drift apart. Returns whether the note saved. */
  const persistNote = async (editor: NoteEditorPopup, rawText: string): Promise<boolean> => {
    if (!userId || !currentBook || currentChapter === null) return false;
    const text = rawText.trim();
    if (!text) return false;
    track("note.create");
    const { data, error: noteError } = await supabase
      .from("notes")
      .insert({
        user_id: userId,
        book: currentBook,
        chapter: currentChapter,
        start_verse: editor.startVerse,
        end_verse: editor.endVerse,
        translation,
        quoted_text: editor.quotedText || null,
        quoted_start_offset: editor.startOffset,
        quoted_end_offset: editor.endOffset,
        note_text: text,
      })
      .select()
      .single();
    if (noteError || !data) {
      console.error("Failed to save note:", noteError?.message ?? "no rows inserted");
      showSaveFailed("Your note");
      return false;
    }
    setNotes((prev) => [...prev, data as Note]);
    onNotesChanged?.();
    const saved = await writeHighlight(editor, editor.highlightColor, editor.highlightId);
    setNoteDraft("");
    setInlineNoteDraft("");
    // The box was grown to fit what was typed into it; empty again, it goes back to one line.
    if (inlineNoteRef.current) inlineNoteRef.current.style.height = "";
    setPopup({
      kind: "verse-actions",
      startVerse: editor.startVerse,
      startOffset: editor.startOffset,
      endVerse: editor.endVerse,
      endOffset: editor.endOffset,
      viaTouch: editor.returnTo?.viaTouch,
      openedBySelection: false,
      highlightId: saved?.id ?? editor.highlightId,
    });
    return true;
  };

  /** Saves the inline "Add a note..." box: builds the same note-editor state the Note button would open
   * (quoted text, colour already on the range or the default yellow, auto-highlight) and hands it to
   * `persistNote`. The text stays in the box if the save fails. */
  const handleSaveInlineNote = async () => {
    if (!popup || popup.kind !== "verse-actions" || savingInlineNote) return;
    if (!inlineNoteDraft.trim()) return;
    setSavingInlineNote(true);
    try {
      await persistNote(buildNoteEditor(popup), inlineNoteDraft);
    } finally {
      setSavingInlineNote(false);
    }
  };

  // The moment a sheet appears for a new range (not on every re-render of the same range, so applying
  // a colour does not yank focus back), hold the range on our own preview mark. With a mouse and a
  // keyboard the note box is focused too. On a touch screen it must not be: focusing it raises the
  // on-screen keyboard over the very sheet it sits in, so the keyboard waits for a tap in the box.
  const sheetRangeKey =
    popup?.kind === "verse-actions" && userId
      ? `${popup.startVerse}:${popup.startOffset}:${popup.endVerse}:${popup.endOffset}`
      : null;
  useEffect(() => {
    if (!sheetRangeKey) return;
    const el = inlineNoteRef.current;
    if (!el) return;
    holdSheetRef.current = true;
    window.getSelection()?.removeAllRanges();
    setHoldPreview(true);
    if (!opensOnScreenKeyboard()) el.focus({ preventScroll: true });
  }, [sheetRangeKey]);

  /** Scrolls the reading area so the text the sheet is about sits above it, adding scroll room under
   * the last verse when there is not enough of the chapter left to scroll into. */
  const revealSheetText = (range: VerseRange) => {
    const sheet = sheetRef.current;
    const scroller = scrollContainerRef.current;
    const startEl = textRefs.current[range.startVerse];
    const endEl = textRefs.current[range.endVerse];
    if (!sheet || !scroller || !startEl || !endEl) return;
    const first = getCaretRectForTextOffset(startEl, range.startOffset);
    const last = getCaretRectForTextOffset(endEl, range.endOffset);
    if (!first || !last) return;
    const box = scroller.getBoundingClientRect();
    const sheetTop = sheet.getBoundingClientRect().top;
    const top = Math.max(box.top, 0) + 8;
    const limit = sheetTop - 12;
    if (first.top < top) {
      scroller.scrollTop -= top - first.top;
      return;
    }
    const by = Math.min(last.bottom - limit, first.top - top);
    if (by <= 0) return;
    if (by > scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) {
      scroller.style.paddingBottom = `${Math.round(box.bottom - sheetTop) + 18}px`;
    }
    scroller.scrollTop += by;
  };

  // Keeps the sheet above the on-screen keyboard (see lib/onScreenKeyboard.ts), and the text it is
  // about above the sheet: when the sheet opens on a range, when the keyboard moves it, and on a
  // touch screen (or while lifted) whenever it grows. With a mouse, a sheet merely changing height
  // never scrolls the reader out from under someone who has scrolled elsewhere.
  const revealedRef = useRef("");
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!popup || !sheet) {
      revealedRef.current = "";
      if (scrollContainerRef.current) scrollContainerRef.current.style.paddingBottom = "";
      return;
    }
    return keepSheetAboveKeyboard(sheet, (lifted, height) => {
      const follow = lifted || opensOnScreenKeyboard();
      const key = `${popup.startVerse}:${popup.endVerse}:${lifted}:${follow ? height : ""}`;
      if (revealedRef.current === key) return;
      revealedRef.current = key;
      // A tag sheet opened from a verse marker carries no character range: reveal the whole verses.
      revealSheetText(
        popup.kind === "tag-picker"
          ? { startVerse: popup.startVerse, startOffset: 0, endVerse: popup.endVerse, endOffset: Number.MAX_SAFE_INTEGER }
          : popup
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popup]);

  // One line, always: if the labelled Note/Tag/Share buttons do not fit on the row, drop to icon-only
  // (their aria-labels stay). Re-measured when the row's width or the text size changes.
  const compactMemoRef = useRef<{ width: number; font: string } | null>(null);
  useLayoutEffect(() => {
    const row = actionsRowRef.current;
    if (!row) return;
    const measure = () => {
      const font = getComputedStyle(row).fontSize;
      const width = row.clientWidth;
      const memo = compactMemoRef.current;
      if (compactActions) {
        // Try labels again only if there is clearly more room than when they last overflowed.
        if (memo && (memo.font !== font || width > memo.width + 40)) {
          compactMemoRef.current = null;
          setCompactActions(false);
        }
      } else if (row.scrollWidth > row.clientWidth + 1) {
        compactMemoRef.current = { width, font };
        setCompactActions(true);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  });

  /** The highlight whose drag handles should currently be shown — whichever one the open sheet is
   * pointing at, whether it was tapped or applied from the sheet itself. */
  const activeHandleHighlightId = popup?.kind === "verse-actions" ? popup.highlightId : undefined;
  const activeHandleHighlight = highlights.find((h) => h.id === activeHandleHighlightId) ?? null;

  // A drag in progress belongs to a specific highlight id — once the popup moves on to a different
  // (or no) highlight, any stale in-flight drag position needs to stop being applied.
  useEffect(() => {
    if (!activeHandleHighlightId) setHandleDrag(null);
  }, [activeHandleHighlightId]);

  const handleRange = activeHandleHighlight
    ? handleDrag && handleDrag.highlightId === activeHandleHighlight.id
      ? handleDrag
      : {
          highlightId: activeHandleHighlight.id,
          startVerse: activeHandleHighlight.start_verse,
          startOffset: activeHandleHighlight.start_offset,
          endVerse: activeHandleHighlight.end_verse,
          endOffset: activeHandleHighlight.end_offset,
        }
    : null;

  /** Live-updates the dragged edge, clamped so it can't cross past the opposite (stationary) edge —
   * past that point "start" and "end" stop being meaningful. */
  const handleHighlightDragChange = (edge: "start" | "end", pos: { verse: number; offset: number }) => {
    if (!handleRange) return;
    if (edge === "start") {
      if (comparePosition(pos.verse, pos.offset, handleRange.endVerse, handleRange.endOffset) >= 0) return;
      setHandleDrag({ ...handleRange, startVerse: pos.verse, startOffset: pos.offset });
    } else {
      if (comparePosition(pos.verse, pos.offset, handleRange.startVerse, handleRange.startOffset) <= 0) return;
      setHandleDrag({ ...handleRange, endVerse: pos.verse, endOffset: pos.offset });
    }
  };

  // Commits a finished edge drag as an in-place UPDATE (possible since sql/016 added the "update own
  // highlights" RLS policy — this used to be a delete-then-insert, which churned the row id and could
  // lose the highlight outright if the insert half failed after the delete had already gone through).
  // A refused update comes back as zero rows via .select().single(), and the on-screen mark simply
  // snaps back to where it was.
  const handleHighlightDragEnd = async () => {
    const drag = handleDrag;
    if (!drag || !userId || !currentBook || currentChapter === null) {
      setHandleDrag(null);
      return;
    }
    const original = highlights.find((h) => h.id === drag.highlightId);
    if (
      !original ||
      (drag.startVerse === original.start_verse &&
        drag.startOffset === original.start_offset &&
        drag.endVerse === original.end_verse &&
        drag.endOffset === original.end_offset)
    ) {
      setHandleDrag(null);
      return;
    }
    const { data, error: hlError } = await supabase
      .from("highlights")
      .update({
        start_verse: drag.startVerse,
        end_verse: drag.endVerse,
        start_offset: drag.startOffset,
        end_offset: drag.endOffset,
      })
      .eq("id", drag.highlightId)
      .select()
      .single();
    setHandleDrag(null);
    if (hlError || !data) {
      // Nothing was written, so the stored row is still the pre-drag one already on screen —
      // clearing handleDrag above is all it takes to snap the mark back to it.
      console.error("Failed to move highlight:", hlError?.message ?? "no rows updated");
      return;
    }
    const moved = data as Highlight;
    setHighlights((hs) => hs.map((h) => (h.id === moved.id ? moved : h)));
    // The row id is unchanged, so the open sheet keeps pointing at it — but its range moved, and the
    // sheet's own range needs to follow so a colour tap or a note lands on the text now marked.
    setPopup((p) =>
      p?.kind === "verse-actions" && p.highlightId === moved.id
        ? {
            ...p,
            startVerse: moved.start_verse,
            startOffset: moved.start_offset,
            endVerse: moved.end_verse,
            endOffset: moved.end_offset,
          }
        : p
    );
  };

  const handleDeleteNote = async (noteId: string) => {
    await supabase.from("notes").delete().eq("id", noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
    if (editingNoteId === noteId) cancelNoteEdit();
    onNotesChanged?.();
  };

  const startNoteEdit = (note: Note) => {
    setEditingNoteId(note.id);
    setEditNoteDraft(note.note_text);
    setNoteEditError(null);
  };

  const cancelNoteEdit = () => {
    setEditingNoteId(null);
    setEditNoteDraft("");
    setNoteEditError(null);
    setSavingNoteEdit(false);
  };

  const handleSaveNoteEdit = async (note: Note) => {
    const text = editNoteDraft.trim();
    if (!text || savingNoteEdit) return;
    if (text === note.note_text) {
      cancelNoteEdit();
      return;
    }
    setSavingNoteEdit(true);
    setNoteEditError(null);
    const { data, error: updateError } = await supabase
      .from("notes")
      .update({ note_text: text, updated_at: new Date().toISOString() })
      .eq("id", note.id)
      .select()
      .single();
    setSavingNoteEdit(false);
    if (updateError || !data) {
      setNoteEditError(
        updateError?.message ? `Couldn't save: ${updateError.message}` : "Couldn't save your changes. Your text is still here — try again."
      );
      return;
    }
    const saved = data as Note;
    setNotes((prev) => prev.map((n) => (n.id === saved.id ? saved : n)));
    cancelNoteEdit();
    onNotesChanged?.();
  };

  const notesForVerse = (verse: number) => notes.filter((n) => n.start_verse <= verse && verse <= n.end_verse);
  /** Every note touching the sheet's range at all — a note anchored to verses 3-4 belongs in the sheet
   * for a selection inside verse 3, and vice versa. */
  const notesForRange = (startVerse: number, endVerse: number) =>
    notes.filter((n) => n.start_verse <= endVerse && n.end_verse >= startVerse);

  /** The highlight currently on the open sheet's range, if any — the swatch matching its colour is the
   * one drawn active, with the ✕ that removes it. */
  const activeHighlight = activeHandleHighlight;
  /** Notes on the open sheet's range — listed inside the sheet with Edit and ✕, so a note can be read,
   * revised, or deleted without leaving the colour swatches behind. */
  const rangeNotes = popup?.kind === "verse-actions" ? notesForRange(popup.startVerse, popup.endVerse) : [];

  /** Raises the unified sheet from a verse's note/tag indicator, which points at a whole verse rather
   * than at a dragged-out range. If a highlight already touches that verse the sheet opens on *that
   * highlight's* own range instead of the whole verse — otherwise its colour wouldn't read as active
   * (a mark over half a verse doesn't enclose the whole one) and the next swatch tap would stack a
   * second, verse-wide highlight on top of the one already there. */
  const openVerseActionsForVerse = (verse: number, textLength: number) => {
    const overlapping = highlights.find((h) => h.start_verse <= verse && h.end_verse >= verse);
    if (overlapping) {
      setPopup({
        kind: "verse-actions",
        startVerse: overlapping.start_verse,
        startOffset: overlapping.start_offset,
        endVerse: overlapping.end_verse,
        endOffset: overlapping.end_offset,
        highlightId: overlapping.id,
      });
      return;
    }
    setPopup({ kind: "verse-actions", startVerse: verse, startOffset: 0, endVerse: verse, endOffset: textLength });
  };
  const tagsForVerse = (verse: number) => verseTags.filter((vt) => vt.start_verse <= verse && verse <= vt.end_verse);

  /** True if some verse_tags row for this tag overlaps the given range at all — used to show a tag chip as active. */
  const isRangeTagged = (startVerse: number, endVerse: number, tagId: string) =>
    verseTags.some((vt) => vt.tag_id === tagId && vt.start_verse <= endVerse && vt.end_verse >= startVerse);

  /** Toggles one existing tag on/off the popup's verse range. Turning off an overlapping multi-verse
   * tag removes that whole span — tags can't be partially detached from just one verse of a range. */
  const handleToggleVerseTag = async (tagId: string) => {
    if (!popup || popup.kind !== "tag-picker" || !userId || !currentBook || currentChapter === null) return;
    const { startVerse, endVerse } = popup;
    const existing = verseTags.find((vt) => vt.tag_id === tagId && vt.start_verse <= endVerse && vt.end_verse >= startVerse);
    if (existing) {
      await supabase.from("verse_tags").delete().eq("id", existing.id);
      setVerseTags((prev) => prev.filter((vt) => vt.id !== existing.id));
    } else {
      const { data, error: vtError } = await supabase
        .from("verse_tags")
        .insert({ user_id: userId, book: currentBook, chapter: currentChapter, start_verse: startVerse, end_verse: endVerse, translation, tag_id: tagId })
        .select()
        .single();
      if (!vtError && data) setVerseTags((prev) => [...prev, data as VerseTag]);
    }
    onNotesChanged?.();
  };

  /** Creates a new custom tag (reusing an existing one of the same name if it already exists) and applies it to the popup's verse range. */
  const handleAddNewTag = async () => {
    if (!popup || popup.kind !== "tag-picker" || !userId) return;
    const name = newTagName.trim();
    if (!name) return;
    setNewTagName("");
    const existingTag = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    let tag = existingTag;
    if (!tag) {
      const { data, error: tagError } = await supabase.from("tags").insert({ user_id: userId, name }).select().single();
      if (tagError || !data) return;
      tag = data as Tag;
      const withNew = [...tags, tag].sort((a, b) => a.name.localeCompare(b.name));
      setTags(withNew);
      saveTags(userId, withNew);
    }
    if (!isRangeTagged(popup.startVerse, popup.endVerse, tag.id)) await handleToggleVerseTag(tag.id);
  };

  // The version was changed somewhere other than the chip (Settings): reload the open chapter.
  useEffect(() => {
    if (translation === loadedTranslationRef.current) return;
    if (currentBook && currentChapter !== null) {
      loadChapter(currentBook, currentChapter, translation).then((ok) => {
        if (!ok) setError(navigator.onLine ? "Couldn't load this passage in that translation." : offlineMessage(translation));
      });
    } else {
      loadedTranslationRef.current = translation;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translation]);

  /** Offline, with a passage that cannot be had in the chosen translation: open it in one that is on
   * the device. */
  const readDownloaded = async (id: string) => {
    const wanted = wantedChapterRef.current;
    setError(null);
    // loadChapter first: it records the translation it is loading, so the saved-version effect above
    // does not load the same chapter a second time.
    const loaded = wanted ? loadChapter(wanted.book, wanted.chapter, id) : null;
    setTranslation(id);
    if (loaded && !(await loaded)) setError(offlineMessage(id));
  };

  /** The reference picker's chapter step. Setting currentBook synchronously (loadChapter sets it
   * again once its fetch resolves) is what keeps the heading and the sheet agreeing about which
   * book we're in while the fetch is still in flight. Also clears any search results, so choosing a
   * passage from the sheet always lands the reader on that passage rather than back in a result
   * list that no longer describes what's on screen. */
  const handlePickChapter = async (bookName: string, chapterNum: number) => {
    setCurrentBook(bookName);
    setShowIntro(false);
    setShowPlans(false);
    setSearchResults(null);
    return loadChapter(bookName, chapterNum, translation);
  };

  /** The sheet's "Introduction to <book>" entry — shows the book intro instead of loading a chapter. */
  const handlePickIntro = (bookName: string) => {
    setCurrentBook(bookName);
    setShowIntro(true);
    setShowPlans(false);
    setSearchResults(null);
  };

  const openReferencePicker = () => setReferencePickerOpen(true);

  const handleIntroJumpToChapter = async (chapter: number, verse?: number) => {
    if (!currentBook) return;
    setShowIntro(false);
    setShowPlans(false);
    const ok = await loadChapter(currentBook, chapter, translation);
    if (ok && verse) setPendingScrollVerse(verse);
  };


  const runSearch = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q) return;

    // A REFERENCE IS A DESTINATION, NOT A SEARCH TERM. "Matthew 1" typed into this box has always
    // meant "take me there", and until now it went to bolls.life as a phrase and came back with
    // nothing. The header draws the grey suggestion (see lib/bibleReference + HeaderTextSearch);
    // this is where accepting it actually lands. Resolved from the raw query rather than handed
    // down as a prop so Enter and the accepted completion take exactly the same path.
    const reference = suggestReference(q);
    if (shouldNavigate(reference) && reference) {
      setSearchError(null);
      const ok = await loadChapter(reference.book, reference.chapter, translation);
      if (ok) {
        setSearchResults(null);
        setShowPlans(false);
        // "Romans 8:28" names a verse, not just a chapter, and this is the only jump in the app
        // that used to ignore that — suggestReference recognised the verse and threw it away, so
        // the reader arrived at Romans 8 verse 1 with no flash and no scroll, which reads as the
        // search being broken. Same pendingScrollVerse a search result or a deep link uses.
        if (reference.verse) setPendingScrollVerse(reference.verse);
      } else {
        setSearchError("Couldn't open that chapter — try again in a moment.");
      }
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      // A downloaded translation is searched on the device, online or off.
      const local = await searchDownloaded(translation, q, MAX_SEARCH_RESULTS).catch(() => null);
      if (local) {
        setSearchResults(local);
        setSearchedQuery(q);
        return;
      }
      if (!navigator.onLine) {
        setSearchError(`You're offline. Searching needs a connection unless the ${translationName(translation)} is downloaded.`);
        setSearchResults(null);
        return;
      }
      // Not downloaded: the text this site ships first; bolls.life only if that cannot be had.
      const shipped = await searchHosted(translation, q, MAX_SEARCH_RESULTS).catch(() => null);
      if (shipped) {
        setSearchResults(shipped);
        setSearchedQuery(q);
        return;
      }
      const url = `https://bolls.life/find/${translation.toUpperCase()}/?search=${encodeURIComponent(q)}&match_case=false&match_whole=true`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("Search failed");
      const data: SearchHit[] = await res.json();
      setSearchResults(data.filter((h) => hitMatchesWholeWords(h.text, q)).slice(0, MAX_SEARCH_RESULTS));
      setSearchedQuery(q);
    } catch {
      setSearchError("Couldn't search right now — try again in a moment.");
      setSearchResults(null);
    } finally {
      setSearching(false);
    }
  };

  // Search input lives in the app header now (see externalSearchQuery/externalSearchNonce) —
  // submitting there (Enter key) bumps the nonce, which is the only thing this effect keys off so a
  // repeated identical search still re-runs.
  useEffect(() => {
    if (externalSearchNonce === undefined) return;
    if (externalSearchQuery) runSearch(externalSearchQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSearchNonce]);

  const handleSearchResultClick = async (hit: SearchHit) => {
    const bookName = BOOKS[hit.book - 1]?.name;
    if (!bookName) return;
    const ok = await loadChapter(bookName, hit.chapter, translation);
    if (!ok && !navigator.onLine) {
      setSearchResults(null);
      setError(offlineMessage(translation));
    }
    if (ok) {
      setPendingScrollVerse(hit.verse);
      setSearchResults(null);
      setShowPlans(false);
    }
  };

  /** True once we know for certain there's no earlier/later chapter to go to (start of Genesis / end of Revelation). */
  const atBibleStart = () => {
    if (!currentBook || currentChapter === null) return false;
    const idx = findBookIndex(currentBook);
    return idx === 0 && currentChapter <= 1;
  };
  const atBibleEnd = () => {
    if (!currentBook || currentChapter === null) return false;
    const idx = findBookIndex(currentBook);
    return idx === BOOKS.length - 1 && currentChapter >= BOOKS[idx].chapters;
  };

  const goToChapter = async (delta: number) => {
    if (!currentBook || currentChapter === null) return;
    const idx = findBookIndex(currentBook);
    let targetBook = currentBook;
    let targetChapter = currentChapter + delta;

    if (idx !== -1 && targetChapter < 1) {
      if (idx === 0) {
        setBoundaryMessage("That's the first chapter of the Bible.");
        return;
      }
      targetBook = BOOKS[idx - 1].name;
      targetChapter = BOOKS[idx - 1].chapters;
    } else if (idx !== -1 && targetChapter > BOOKS[idx].chapters) {
      if (idx === BOOKS.length - 1) {
        setBoundaryMessage("That's the last chapter of the Bible.");
        return;
      }
      targetBook = BOOKS[idx + 1].name;
      targetChapter = 1;
    } else if (targetChapter < 1) {
      // Unknown book (not in the canon table) — can't cross a boundary we don't know the shape of.
      setBoundaryMessage(`That's the first chapter of ${currentBook}.`);
      return;
    }

    const ok = await loadChapter(targetBook, targetChapter, translation);
    if (!ok) {
      setBoundaryMessage(
        !navigator.onLine
          ? offlineMessage(translation)
          : delta > 0
            ? `Couldn't load the next chapter.`
            : `Couldn't load the previous chapter.`
      );
    }
  };

  return (
    <div
      className={`bible-panel ${expand ? "panel-expand" : ""} ${hidden ? "bible-panel-hidden" : ""}`}
      style={expand ? undefined : style}
    >
      <div className="bible-panel-scroll" ref={scrollContainerRef}>

      {/* The book/chapter/verse pickers that used to sit here are now behind the chapter heading —
          see ReferencePicker. They cost a permanent row of every phone screen for a tap that happens
          once a session, and the heading below already says what they said.

          The reading-progress stat that used to sit here now lives under the chapter heading,
          immediately above the passage — see .bible-chapters-read. It spent a few hours in the
          toolbar row below as a mark and a number; that was too small to read on a phone. */}

      {/* The translation picker and the Listen chip had a row of their own here. They are now on the
          chapter-navigation row below (see .bible-passage-header), which they share with the ‹ › and
          the chapter heading, and the row they used to occupy is gone entirely. Same trade as the
          two above it: nothing was removed, it was folded into a line the reader already had.

          What is left standing here is the <audio> element itself, which draws nothing.

          Mounted for every WEB chapter and never drawn — see the src effect for why it can't wait
          until the reader presses play. preload="none" keeps that free (verified: no request to
          archive.org until the press). It deliberately survives an error too; unmounting it there
          would leave the Listen button with nothing to call, i.e. dead until the chapter changed.

          IT STAYS OUT HERE, ABOVE THE PASSAGE BLOCK, AND NOT BESIDE THE BUTTON THAT DRIVES IT.
          The passage block unmounts on every chapter turn (`loading` gates it), and an <audio>
          element that unmounts is an <audio> element that stops — which would break both continuous
          listening across a chapter turn and the auto-advance at the end of one. Its own condition
          (`audioSrc`) deliberately survives that window. */}
      {audioSrc && (
        <audio
          ref={audioElRef}
          className="bible-audio-element"
          preload="none"
          src={audioSrc}
          onPlay={() => {
            isPlayingRef.current = true;
          }}
          onPlaying={() => {
            continuingRef.current = false;
            isPlayingRef.current = true;
            setAudioState("playing");
          }}
          onWaiting={() => {
            // Buffering mid-run says "loading", but must never wake a player the reader paused.
            setAudioState((s) => (s === "idle" ? s : "loading"));
          }}
          onPause={() => {
            if (continuingRef.current) return; // the src swap's own pause — see continuingRef
            isPlayingRef.current = false;
            setAudioState("idle");
          }}
          onEnded={handleAudioEnded}
          onError={handleAudioError}
        />
      )}

      {/* Only on screen when narration the reader actually asked for failed, so it costs nothing the
          rest of the time — which is the whole point of having removed the bar it used to sit in.
          It sits above the passage rather than under the Listen chip that produced it: the chip is
          on the chapter row now, and threading an error message into that row would put back the
          height this change just took out. Pressing Listen again retries; see handleListenPress. */}
      {audioError && audioAsked && <p className="bible-audio-error no-print">{audioError}</p>}

      {searching && <p className="bible-status">Searching…</p>}
      {searchError && <p className="bible-status bible-error">{searchError}</p>}

      {searchResults && (
        <div className="bible-search-results">
          <div className="bible-search-results-header">
            <span className="bible-search-results-count">
              {searchResults.length === 0 ? "No matches" : `${searchResults.length} result${searchResults.length === 1 ? "" : "s"}`}
            </span>
            <button type="button" className="bible-search-results-clear" onClick={() => setSearchResults(null)}>
              Clear
            </button>
          </div>
          {searchResults.length === 0 && (
            <p className="bible-search-results-empty">
              Nothing in this translation matches. Try a single word, or another spelling.
            </p>
          )}
          <ul>
            {searchResults.map((hit) => {
              const bookName = BOOKS[hit.book - 1]?.name;
              if (!bookName) return null;
              // Canonical order: 1-39 Old Testament, 40-43 the Gospels, 44-66 the rest of the New.
              const section = hit.book <= 39 ? "ot" : hit.book <= 43 ? "gospel" : "nt";
              return (
                <li key={`${hit.book}-${hit.chapter}-${hit.verse}`}>
                  <button type="button" onClick={() => handleSearchResultClick(hit)}>
                    <span className={`bible-search-result-ref bible-search-result-ref-${section}`}>
                      {bookName} {hit.chapter}:{hit.verse}
                    </span>
                    <span className="bible-search-result-text">{markMatches(cleanSearchText(hit.text), searchedQuery)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {loading && <p className="bible-status">Loading…</p>}
      {error && <p className="bible-status bible-error">{error}</p>}
      {error && !online && (
        <div className="offline-switch">
          {TRANSLATIONS.filter((t) => downloads.installed.includes(t.id)).map((t) => (
            <button key={t.id} type="button" onClick={() => readDownloaded(t.id)}>
              Read the downloaded {t.short}
            </button>
          ))}
          {offlineOffered && (
            <button type="button" onClick={() => setOfflineSheetOpen(true)}>
              Offline downloads
            </button>
          )}
        </div>
      )}

      {/* Cold-start welcome — nothing else renders here until a book is picked, and a silently
          blank column reads as broken rather than waiting for input. Held back while `initializing`
          (App is still resolving the session and any saved reading position) so a returning
          signed-in reader doesn't see this flash before their restored chapter lands instead — see
          App's bibleInitializing. A plain loading line stands in for that brief window. */}
      {!showPlans && !currentBook && !showIntro && !passage && !loading && !error && !searching && !searchResults && (
        initializing ? (
          <p className="bible-status">Loading…</p>
        ) : (
          <div className="bible-welcome">
            {/* The one surface with room for the brand to introduce itself — and the only place the
                slogan reaches mobile readers, whose header drops the wordmark entirely. */}
            <div className="bible-welcome-brand">
              <p className="bible-welcome-wordmark">Capstone Bible</p>
              <p className="brand-tagline">God&rsquo;s Word. Every day.</p>
            </div>
            <p className="bible-welcome-title">Select a book to start reading</p>
            {/* "above" used to point at the picker row this replaced. With nothing above, the
                welcome screen needs its own way into the sheet — a reader with no book selected has
                no chapter heading to tap yet. */}
            <button type="button" className="bible-welcome-choose" onClick={openReferencePicker}>
              Choose a book
            </button>
            <p className="bible-welcome-text">
              Places and people in the text link to the interactive map and their full histories.
            </p>
            {READING_PLANS_ENABLED && (
            <div className="bible-welcome-plans">
              <p className="bible-welcome-plans-title">Or follow a guided reading plan</p>
              {READING_PLANS.map((plan) => (
                <button
                  key={plan.id}
                  type="button"
                  className="bible-welcome-plan-link"
                  onClick={() => openPlansView(plan.id)}
                >
                  <span>{plan.title}</span>
                  <span className="bible-welcome-plan-days">{plan.days.length} days</span>
                </button>
              ))}
            </div>
            )}
          </div>
        )
      )}

      {READING_PLANS_ENABLED && showPlans && !searchResults && (
        <ReadingPlansView
          openPlanId={openPlanId}
          onOpenPlan={setOpenPlanId}
          progress={planProgress}
          onSelectDay={handleSelectPlanDay}
          onToggleDay={handleTogglePlanDay}
          onClose={() => setShowPlans(false)}
        />
      )}

      {!showPlans && showIntro && currentBook && !searchResults && (
        <BookIntroView
          book={currentBook}
          onJumpToChapter={handleIntroJumpToChapter}
          /* The intro's own heading opens the same sheet, so this surface isn't a dead end now that
             the picker row above it is gone. */
          onChangePassage={openReferencePicker}
          onBack={onBookIntroBack}
          onSelectLocation={onSelectLocation}
          onSelectPoi={onSelectPoi}
          onSelectPerson={onSelectPerson}
          onSelectTopic={onSelectTopic}
        />
      )}

      {!showPlans && !showIntro && passage && !loading && !error && !searchResults && (
        <div className="bible-passage">
          {/* The reader's ONE control row — one row at EVERY text size, which is the whole point of
              it. Translation on the left, chapter navigation in the middle, Listen on the right; the
              full-width translation row that used to sit above the panel is gone, and with it the
              last band of chrome between the top of the reader and the first verse.

              When the row runs out of width the chapter NAME gives — it wraps, to two lines and no
              further, and the type on the row grows sub-linearly with the reader's setting so that
              it can. The controls never drop to a line of their own. See .bible-passage-header. */}
          {headerSlot === undefined ? (
          <div className="bible-passage-header" data-tour={TOUR_ANCHORS.bibleControls}>
          <div className="bible-passage-grid">
            <div className="bible-passage-nav">
              <button
                type="button"
                className="bible-chapter-nav-small"
                onClick={() => goToChapter(-1)}
                disabled={atBibleStart()}
                aria-label="Previous chapter"
                title="Previous chapter"
              >
                ‹
              </button>
              {/* The heading IS the navigation now — it already names the passage, so it costs no row
                  of its own. The ‹ › arrows either side stay: they're the fast path between adjacent
                  chapters and the sheet would be three taps for the same thing. */}
              <h4 className="bible-passage-title">
                <button
                  type="button"
                  className={`bible-passage-title-btn${chapterMarkedRead ? " is-read" : ""}`}
                  onClick={openReferencePicker}
                  aria-haspopup="dialog"
                  aria-expanded={referencePickerOpen}
                  aria-label={`${passage.reference}${chapterMarkedRead ? " — read" : ""} — choose a different book, chapter or verse`}
                  title={chapterMarkedRead ? `${passage.reference} — read` : passage.reference}
                >
                  {/* Read state lives in the chip itself so it costs no row: the check only exists
                      (and the chip only widens, except for long names, where it is a corner badge so the
                      row never gains a line) once chapterMarkedRead is true — the same state the
                      checkbox at the foot of the chapter drives. */}
                  {chapterMarkedRead && (
                    <span
                      className={`bible-passage-title-check${passage.reference.length >= 13 ? " is-badge" : ""}`}
                      aria-hidden="true"
                    >
                      ✓
                    </span>
                  )}
                  <FitLabel reference={passage.reference} />
                  <span className="bible-passage-title-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>
              </h4>
              <button
                type="button"
                className="bible-chapter-nav-small"
                onClick={() => goToChapter(1)}
                disabled={atBibleEnd()}
                aria-label="Next chapter"
                title="Next chapter"
              >
                ›
              </button>
            </div>

            {/* The transport itself, not a disclosure toggle: press to start, press again to pause.
                The native <audio> controls this replaced cost ~100px of the phone's screen above the
                first verse, every time a reader turned the narration on. Its scrubber and
                elapsed/remaining readout went with it — a deliberate trade for that space, not an
                oversight. It sat on a row of its own until this change; now it shares this one. */}
            {audioEligible && (
              <button
                type="button"
                data-tour={TOUR_ANCHORS.listen}
                className={`bible-plans-chip bible-listen-chip${audioState === "idle" ? "" : " bible-plans-chip-active"}`}
                onClick={handleListenPress}
                aria-pressed={audioState !== "idle"}
                aria-label={
                  audioState === "playing"
                    ? "Pause the narration of this chapter"
                    : audioState === "loading"
                      ? "Loading the narration of this chapter"
                      : "Listen to this chapter"
                }
                // The full credit also lives under the chapter, where a phone can actually reach it —
                // this tooltip is a desktop convenience, not the app's attribution.
                title={CHAPTER_AUDIO_CREDIT}
              >
                {audioState === "playing" ? (
                  <>
                    <Icon name="pause" inline /> <span className="bible-listen-word">Pause</span>
                  </>
                ) : (
                  <>
                    {/* Buffering changes the MARK and not the word. "Loading…" here read honestly and
                        cost 26px, which came out of the translation control beside it and clipped
                        "World English Bible (WEB)" to "(WEB" on a 375px screen — shipped once and
                        caught on the live site. The word stays "Listen" because that is still true:
                        nothing is playing yet, and a press still means stop. The row it shares is
                        tighter than that one was; 70px is still the whole budget. */}
                    {audioState === "loading" ? (
                      <span className="bible-listen-spinner" aria-hidden="true" />
                    ) : (
                      <Icon name="volume" inline />
                    )}{" "}
                    <span className="bible-listen-word">Listen</span>
                  </>
                )}
              </button>
            )}
          </div>
          </div>
          ) : (
            headerSlot && createPortal(
              /* Phone: the ‹ Book Chapter ▾ › group and the listen icon live in the top bar (App's
                 .header-center slot), not in a row of the reader. */
              <div className="header-reader" data-tour={TOUR_ANCHORS.bibleControls}>
            <div className="bible-passage-nav">
              <button
                type="button"
                className="bible-chapter-nav-small"
                onClick={() => goToChapter(-1)}
                disabled={atBibleStart()}
                aria-label="Previous chapter"
                title="Previous chapter"
              >
                ‹
              </button>
              {/* The heading IS the navigation now — it already names the passage, so it costs no row
                  of its own. The ‹ › arrows either side stay: they're the fast path between adjacent
                  chapters and the sheet would be three taps for the same thing. */}
              <h4 className="bible-passage-title">
                <button
                  type="button"
                  className={`bible-passage-title-btn${chapterMarkedRead ? " is-read" : ""}`}
                  onClick={openReferencePicker}
                  aria-haspopup="dialog"
                  aria-expanded={referencePickerOpen}
                  aria-label={`${passage.reference}${chapterMarkedRead ? " — read" : ""} — choose a different book, chapter or verse`}
                  title={chapterMarkedRead ? `${passage.reference} — read` : passage.reference}
                >
                  {/* Read state lives in the chip itself so it costs no row: the check only exists
                      (and the chip only widens, except for long names, where it is a corner badge so the
                      row never gains a line) once chapterMarkedRead is true — the same state the
                      checkbox at the foot of the chapter drives. */}
                  {chapterMarkedRead && (
                    <span
                      className={`bible-passage-title-check${passage.reference.length >= 13 ? " is-badge" : ""}`}
                      aria-hidden="true"
                    >
                      ✓
                    </span>
                  )}
                  <FitLabel reference={passage.reference} />
                  <span className="bible-passage-title-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>
              </h4>
              <button
                type="button"
                className="bible-chapter-nav-small"
                onClick={() => goToChapter(1)}
                disabled={atBibleEnd()}
                aria-label="Next chapter"
                title="Next chapter"
              >
                ›
              </button>
            </div>


                {audioEligible && (
                  <button
                    type="button"
                    data-tour={TOUR_ANCHORS.listen}
                    className={`header-listen-btn${audioState === "idle" ? "" : " is-active"}`}
                    onClick={handleListenPress}
                    aria-pressed={audioState !== "idle"}
                    aria-label={
                      audioState === "playing"
                        ? "Pause the narration of this chapter"
                        : audioState === "loading"
                          ? "Loading the narration of this chapter"
                          : "Listen to this chapter"
                    }
                    title={CHAPTER_AUDIO_CREDIT}
                  >
                    {audioState === "playing" ? (
                      <Icon name="pause" />
                    ) : audioState === "loading" ? (
                      <span className="bible-listen-spinner" aria-hidden="true" />
                    ) : (
                      <Icon name="volume" />
                    )}
                  </button>
                )}
              </div>,
              headerSlot,
            )
          )}

          {/* Under the chapter heading, in the sentence it has always been — the owner's call, made
              after seeing it as a mark and a number in the toolbar and finding that unreadable. It
              is a line of prose about the reader's own month, so it is read, not scanned, and
              shrinking it to fit somewhere cheaper was the wrong trade. The space it takes is spent
              deliberately; do not try to win it back with a smaller size, a lighter colour or a
              shorter string.

              What it does NOT do is stack a third gap between the heading and the first verse: it
              pulls up into the margin the heading already had and hands its own back to the passage,
              so the whole move costs the line of text and nothing else. See .bible-chapters-read.

              Inside the passage block on purpose — it sits under a chapter heading, so it appears
              where there is a chapter to head. The intro, the plans view and search results do not
              get an orphaned reading stat with nothing above it. */}
          {/* No aria-label and no role: the sentence is on screen now, so it is already the
              accessible name, and Icon marks itself aria-hidden when it has no title of its own.
              The compact form needed role="img" precisely because a mark and a digit did not say
              anything on their own. */}
          {!online && (
            <p className="bible-offline-line no-print" role="status">
              {downloads.installed.includes(passage.translationId)
                ? "Offline: reading the copy downloaded on this device."
                : "You're offline."}
            </p>
          )}

          {READING_PLANS_ENABLED && chaptersThisMonth !== null && (
            <p className="bible-chapters-read no-print">
              {/* Zero is what every reader sees on the 1st, and "0 chapters read this month" read as
                  lost progress (Robbie, 2026-12-01: "The read marks reset."). The marks are untouched;
                  only the month rolled over. So zero is an invitation, not a score. */}
              <Icon name="bible" inline />{" "}
              {chaptersThisMonth === 0
                ? "Start this month's reading"
                : `${chaptersThisMonth} ${chaptersThisMonth === 1 ? "chapter" : "chapters"} read this month`}
            </p>
          )}

          <div className="bible-verses">
            {passage.verses.map((v) => {
              const text = v.text.trim();
              const verseNotes = notesForVerse(v.verse);
              const verseTagList = tagsForVerse(v.verse);
              const clippedHighlights: ClippedHighlight[] = highlights.flatMap((h) => {
                // While this highlight's handle is being dragged, render its live (uncommitted)
                // extent instead of the stored one, so the mark visibly grows/shrinks with the drag.
                const live = handleDrag && handleDrag.highlightId === h.id ? handleDrag : null;
                const clip = clipRangeForVerse(
                  live?.startVerse ?? h.start_verse,
                  live?.startOffset ?? h.start_offset,
                  live?.endVerse ?? h.end_verse,
                  live?.endOffset ?? h.end_offset,
                  v.verse,
                  text.length
                );
                return clip ? [{ highlight: h, startOffset: clip.start, endOffset: clip.end }] : [];
              });
              const previewRange =
                popup?.kind === "verse-actions" && (popup.viaTouch || holdPreview)
                  ? clipRangeForVerse(popup.startVerse, popup.startOffset, popup.endVerse, popup.endOffset, v.verse, text.length)
                  : null;
              return (
                <p
                  key={`${v.chapter}:${v.verse}`}
                  className={flashVerse === v.verse ? "verse-flash" : undefined}
                  ref={(el) => {
                    verseRefs.current[v.verse] = el;
                  }}
                >
                  <span className="bible-verse-num">{v.verse}</span>
                  <VerseText
                    text={text}
                    book={currentBook ?? undefined}
                    chapter={v.chapter}
                    verse={v.verse}
                    onSelectLocation={onSelectLocation}
                    onSelectPoi={onSelectPoi}
                    onSelectPerson={onSelectPerson}
                    onSelectTopic={onSelectTopic}
                    highlights={clippedHighlights}
                    // Tapping an existing highlight raises the same full sheet a fresh selection does
                    // (owner's item 4) — its colour showing as active with the ✕ that removes it, and
                    // Note/Tag/Share right there, so a note can be added to already-highlighted text.
                    onHighlightClick={(highlight) =>
                      setPopup({
                        kind: "verse-actions",
                        startVerse: highlight.start_verse,
                        startOffset: highlight.start_offset,
                        endVerse: highlight.end_verse,
                        endOffset: highlight.end_offset,
                        highlightId: highlight.id,
                      })
                    }
                    previewRange={previewRange}
                    textRef={(el) => {
                      textRefs.current[v.verse] = el;
                    }}
                  />
                  {verseNotes.length > 0 && (
                    <button
                      type="button"
                      className="verse-note-indicator"
                      aria-label={`View ${verseNotes.length === 1 ? "note" : "notes"} on this verse`}
                      // Opens the same unified sheet as everything else, anchored to this whole verse
                      // — the note is listed there with Edit/✕ alongside the colour swatches, so the
                      // note popup is no longer a separate, note-only dead end.
                      onClick={() => openVerseActionsForVerse(v.verse, text.length)}
                    >
                      <Icon name="notes" />
                    </button>
                  )}
                  {verseTagList.length > 0 && (
                    <button
                      type="button"
                      className="verse-tag-indicator"
                      aria-label={`View ${verseTagList.length === 1 ? "tag" : "tags"} on this verse`}
                      onClick={() => openVerseActionsForVerse(v.verse, text.length)}
                    >
                      <Icon name="tag" />
                    </button>
                  )}
                </p>
              );
            })}
          </div>

          {userId ? (
            <label className="bible-mark-read no-print">
              <input type="checkbox" checked={chapterMarkedRead} onChange={handleToggleChapterRead} disabled={!online} />
              Mark {passage.reference} as read{!online && " (needs a connection)"}
            </label>
          ) : (
            // A guest: same control, never ticked; ticking it asks for the account that keeps their place.
            <label className="bible-mark-read no-print">
              <input
                type="checkbox"
                checked={false}
                onChange={() => askForAccount(GUEST_PROMPTS.keepPlace)}
              />
              Mark {passage.reference} as read
            </label>
          )}

          <div className="bible-chapter-nav">
            <button
              type="button"
              onClick={() => goToChapter(-1)}
              disabled={atBibleStart()}
            >
              ← Previous Chapter
            </button>
            <button type="button" onClick={() => goToChapter(1)} disabled={atBibleEnd()}>
              Next Chapter →
            </button>
          </div>
          {boundaryMessage && <p className="bible-status">{boundaryMessage}</p>}

          {/* The narration credit's new home, now that the player bar it used to sit in is gone.
              This line already exists to say where the words came from, so saying where the voice
              came from belongs in the same breath — and it sits below the chapter, where it costs
              the scripture no screen. The credit is a courtesy, not a licence condition (the WEB
              text is public domain and eBible.org asks nothing for Henson's recording), but this is
              a paid product reading someone else's voice work aloud, so it stays. */}
          <p className="bible-translation-credit">
            {passage.translationName}, {translationFor(passage.translationId)?.credit ?? "Public Domain"}
            {audioEligible && ` · ${CHAPTER_AUDIO_CREDIT_SHORT}`}
            {translationFor(passage.translationId)?.attribution && (
              <>
                {" · "}
                {translationFor(passage.translationId)!.attribution!.text}{" "}
                <a href={translationFor(passage.translationId)!.attribution!.url} target="_blank" rel="noopener noreferrer">
                  berean.bible
                </a>
              </>
            )}
          </p>
        </div>
      )}
      </div>

      {/* A sibling of the scroll container, not a child of it — same reason the verse-action sheet
          is (see .bible-panel-scroll in App.css): anchored to the panel's visible box so it stays
          put instead of scrolling away with the passage underneath it. */}
      <ReferencePicker
        open={referencePickerOpen}
        currentBook={currentBook}
        currentChapter={showIntro ? null : currentChapter}
        userId={userId}
        chapterReadReset={chapterReadReset}
        currentChapterRead={chapterMarkedRead}
        onClose={() => setReferencePickerOpen(false)}
        onPickIntro={handlePickIntro}
        onPickChapter={handlePickChapter}
      />

      {shareCardSpec && (
        <ShareCardModal
          spec={shareCardSpec}
          filename={shareFilename(shareCardSpec.title)}
          onClose={() => setShareCardSpec(null)}
        />
      )}

      {offlineSheetOpen && <OfflineBiblesSheet onClose={() => setOfflineSheetOpen(false)} />}

      {colorSheetOpen && online && popup?.kind === "verse-actions" && (
        <HighlightColorSheet
          initialHex={activeHighlight ? highlightHex(activeHighlight.color) : null}
          initialOpacity={activeHighlight ? highlightOpacity(activeHighlight.color) : 100}
          hasHighlight={!!activeHighlight}
          userId={userId}
          onApply={handleApplyCustomColor}
          onRemove={async () => {
            if (activeHighlight) await handleRemoveHighlight(activeHighlight.id);
            setColorSheetOpen(false);
          }}
          onClose={() => setColorSheetOpen(false)}
        />
      )}

      {handleRange && online && (
        <HighlightHandles
          start={{ verse: handleRange.startVerse, offset: handleRange.startOffset }}
          end={{ verse: handleRange.endVerse, offset: handleRange.endOffset }}
          getVerseTextEl={(verse) => textRefs.current[verse] ?? null}
          findVerseAndOffset={findVerseAndOffset}
          onDragChange={handleHighlightDragChange}
          onDragEnd={handleHighlightDragEnd}
          scrollContainer={scrollContainerRef.current}
        />
      )}

      {popup && (
        <div className="verse-sheet" ref={sheetRef}>
          {/* The one unified verse-action sheet. Same contents no matter how it was opened, and every
              control reflects the current state of the range rather than offering a one-way action:
              the swatch already on the passage wears a ✕ that removes it, any other swatch changes it,
              and notes sit right underneath with Edit and ✕ of their own. */}
          {popup.kind === "verse-actions" && (
            <>
              {/* Sheet chrome, not an action: the dismiss control is parked in the top-right corner,
                  out of the action row, so it reads as "close this window" rather than as one more
                  button beside Share — and so it can't be confused with the ✕ on the active swatch,
                  which removes the highlight. The wrapper is a zero-height sticky strip, so the
                  button stays in the corner even when a long note list scrolls underneath it. */}
              <div className="verse-sheet-chrome">
                <button type="button" className="verse-popup-close" onClick={closePopup} aria-label="Close" title="Close">
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className={`verse-sheet-actions${compactActions ? " is-compact" : ""}`} ref={actionsRowRef}>
                {userId && !online ? (
                  <span className="verse-popup-offline-note">Offline: highlighting, notes and tags need a connection.</span>
                ) : userId ? (
                  <>
                    {/* Yellow is the one quick swatch; every other colour (and the four older names) lives
                        behind the rainbow button's Colors sheet. */}
                    {(() => {
                      const activeIsYellow = !!activeHighlight && sameHighlightColor(activeHighlight.color, "yellow");
                      return (
                        <button
                          type="button"
                          className={`verse-popup-color verse-popup-color-yellow${activeIsYellow ? " is-active" : ""}`}
                          aria-pressed={activeIsYellow}
                          aria-label={activeIsYellow ? "Remove yellow highlight" : "Highlight yellow"}
                          title={activeIsYellow ? "Remove yellow highlight" : "Highlight yellow"}
                          // Clicking a button naturally collapses the mouse-drag text selection on desktop
                          // (a real, user-driven selectionchange), which the effect above treats the same as
                          // tapping/clicking elsewhere and closes the sheet — preventDefault on mousedown
                          // stops the browser from collapsing the selection in the first place, so the sheet
                          // and its selection both survive the click and Note/Tag/Share can still follow.
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyHighlightColor("yellow")}
                        />
                      );
                    })()}
                    {(() => {
                      const otherActive = !!activeHighlight && !sameHighlightColor(activeHighlight.color, "yellow");
                      return (
                        <button
                          type="button"
                          className={`verse-popup-color verse-popup-color-wheel${otherActive ? " is-active-wheel" : ""}`}
                          style={otherActive ? ({ "--wheel-dot": highlightHex(activeHighlight!.color) } as React.CSSProperties) : undefined}
                          aria-haspopup="dialog"
                          aria-label={otherActive ? "More colors (current highlight is not yellow)" : "More colors"}
                          title="More colors"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            holdSelectionForSheet();
                            setColorSheetOpen(true);
                          }}
                        />
                      );
                    })()}
                    <button
                      type="button"
                      className="verse-popup-note-btn"
                      aria-label={rangeNotes.length > 0 ? "Add note" : "Note"}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleOpenNoteEditor}
                    >
                      <Icon name="notes" inline />
                      <span className="verse-popup-btn-label"> Note</span>
                    </button>
                    <button
                      type="button"
                      className="verse-popup-tag-btn"
                      aria-label="Tag"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        setPopup({ kind: "tag-picker", startVerse: popup.startVerse, endVerse: popup.endVerse, returnTo: popup })
                      }
                    >
                      <Icon name="tag" inline />
                      <span className="verse-popup-btn-label"> Tag</span>
                    </button>
                  </>
                ) : (
                  <>
                    {/* A guest sees the same actions an account has; each one asks, at that moment, for
                        the free account that would keep it (lib/accountPrompt.ts). Nothing is saved. */}
                    <button
                      type="button"
                      className="verse-popup-color verse-popup-color-yellow"
                      aria-label="Highlight yellow"
                      title="Highlight yellow"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => askForAccount(GUEST_PROMPTS.highlight)}
                    />
                    <button
                      type="button"
                      className="verse-popup-note-btn"
                      aria-label="Note"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => askForAccount(GUEST_PROMPTS.note)}
                    >
                      <Icon name="notes" inline />
                      <span className="verse-popup-btn-label"> Note</span>
                    </button>
                    <button
                      type="button"
                      className="verse-popup-tag-btn"
                      aria-label="Tag"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => askForAccount(GUEST_PROMPTS.tag)}
                    >
                      <Icon name="tag" inline />
                      <span className="verse-popup-btn-label"> Tag</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="verse-popup-share-btn"
                  aria-label="Share"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleShareVerseCard}
                >
                  <Icon name="share" inline />
                  <span className="verse-popup-btn-label"> Share</span>
                </button>
              </div>

              {userId && online && (
                // Type a note without tapping Note first. Saves through the same persistNote() the full
                // editor uses. Enter saves, Shift+Enter is a newline.
                <form
                  className="verse-popup-inline-note"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveInlineNote();
                  }}
                >
                  <textarea
                    ref={inlineNoteRef}
                    rows={1}
                    value={inlineNoteDraft}
                    maxLength={8000}
                    placeholder="Add a note..."
                    aria-label="Add a note to the selected verses"
                    enterKeyHint="send"
                    onChange={(e) => {
                      setInlineNoteDraft(e.target.value);
                      e.target.style.height = "auto";
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 96)}px`;
                    }}
                    onFocus={() => {
                      holdSheetRef.current = true;
                      setHoldPreview(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSaveInlineNote();
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="verse-popup-inline-save"
                    disabled={!inlineNoteDraft.trim() || savingInlineNote}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {savingInlineNote ? "Saving…" : "Save"}
                  </button>
                </form>
              )}

              {rangeNotes.length > 0 && (
                <div className="verse-popup-notes-list">
                  {rangeNotes.map((n) => (
                    <div key={n.id} className="verse-popup-note-item">
                      {n.quoted_text && <p className="verse-popup-quoted">"{n.quoted_text}"</p>}
                      {editingNoteId === n.id ? (
                        <>
                          <textarea
                            className="verse-popup-note-edit-textarea"
                            value={editNoteDraft}
                            onChange={(ev) => setEditNoteDraft(ev.target.value)}
                            rows={3}
                            maxLength={8000}
                            aria-label="Edit note"
                            autoFocus={!opensOnScreenKeyboard()}
                          />
                          {noteEditError && <p className="verse-popup-note-error">{noteEditError}</p>}
                          <div className="verse-popup-note-item-actions">
                            <button type="button" onClick={() => handleSaveNoteEdit(n)} disabled={!editNoteDraft.trim() || savingNoteEdit}>
                              {savingNoteEdit ? "Saving…" : "Save"}
                            </button>
                            <button type="button" onClick={cancelNoteEdit} disabled={savingNoteEdit}>
                              Cancel
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="verse-popup-note-row">
                          <p>{n.note_text}</p>
                          {online && (
                          <div className="verse-popup-note-item-actions">
                            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => startNoteEdit(n)}>
                              ✎ Edit
                            </button>
                            {/* ✕ deletes only the note — the highlight underneath it survives (owner's item 4). */}
                            <button
                              type="button"
                              className="verse-popup-note-delete"
                              aria-label="Delete note"
                              title="Delete note"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleDeleteNote(n.id)}
                            >
                              ✕
                            </button>
                          </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {popup.kind === "note-editor" && (
            <div className="verse-popup-note-editor">
              {popup.quotedText && <p className="verse-popup-quoted">"{popup.quotedText}"</p>}
              <textarea
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Write a note…"
                autoFocus={!opensOnScreenKeyboard()}
              />
              {/* Saving also highlights the quoted text (owner's item 3); these pick the colour it gets. */}
              <div className="verse-popup-note-highlight-row">
                <span className="verse-popup-note-highlight-label">Highlight</span>
                {HIGHLIGHT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`verse-popup-color verse-popup-color-${color}${popup.highlightColor === color ? " is-chosen" : ""}`}
                    aria-pressed={popup.highlightColor === color}
                    aria-label={`Highlight this note's text ${color}`}
                    title={color}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setPopup((p) => (p?.kind === "note-editor" ? { ...p, highlightColor: color } : p))}
                  />
                ))}
              </div>
              <div className="verse-popup-note-actions">
                <button type="button" onClick={() => (popup.returnTo ? setPopup(popup.returnTo) : closePopup())}>
                  Cancel
                </button>
                <button type="button" className="verse-popup-save" onClick={handleSaveNote} disabled={!noteDraft.trim() || !online}>
                  Save
                </button>
              </div>
              {!online && <p className="verse-popup-offline-note" role="status">Offline: your text stays here and can be saved once you're connected.</p>}
            </div>
          )}

          {popup.kind === "tag-picker" && (
            <div className="verse-popup-tag-picker">
              {!online && <p className="verse-popup-offline-note">Offline: tags need a connection.</p>}
              {online && <TagPicker
                tags={tags}
                isActive={(tagId) => isRangeTagged(popup.startVerse, popup.endVerse, tagId)}
                onToggle={handleToggleVerseTag}
                newTagName={newTagName}
                onNewTagNameChange={setNewTagName}
                onAddNewTag={handleAddNewTag}
              />}
              <button
                type="button"
                className="verse-popup-close-full"
                onClick={() => (popup.returnTo ? setPopup(popup.returnTo) : setPopup(null))}
              >
                {popup.returnTo ? "Done" : "Close"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
