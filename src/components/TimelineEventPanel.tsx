import type { TimelineEvent, TimelineDateCertainty } from "../data/types";
import ArticleBodyGate from "./ArticleBodyGate";
import { bundleHashOf, outlineOfHeader, useArticleBody } from "../lib/articleBodies";
import { mergeBody } from "../lib/articleBodySpec";
import { timelineEvents } from "../data/timelineEvents";
import { DigDeeper, Snapshot } from "./ArticleSections";
import LinkedVerseText from "./LinkedVerseText";
import ArticleHeader from "./ArticleHeader";
import { ArticleReadCheck, ArticleReadToggle } from "./ArticleReadToggle";
import YoungEarthDateNote from "./YoungEarthDateNote";

interface TimelineEventPanelProps {
  event: TimelineEvent | null;
  /** Present only when there's somewhere to go back to (i.e. this panel was reached by clicking a
   * cross-link from another person/place/topic/event's details) — renders a "Back" button when set. */
  onBack?: () => void;
  /** Desktop only — App.tsx withholds it on mobile, where the article is a full tab reached from
   * the bottom bar and Back already returns the reader to the tab they came from. Renders the
   * shared close control (CloseButton.tsx) in the top right of the back row. */
  onClose?: () => void;
  onSelectVerse?: (reference: string) => void;
  onSelectLocation: (id: string) => void;
  onSelectPoi: (id: string) => void;
  onSelectPerson: (id: string) => void;
  onSelectTopic: (id: string) => void;
  onSelectTimelineEvent: (id: string) => void;
  expand?: boolean;
  style?: React.CSSProperties;
}

/** Small badge shown beside the date whenever it isn't firmly established — "firm" gets no badge,
 * so anchored dates read plainly and everything else is visibly qualified. */
/** Every event that names `id` in its own `collapsedInto` — i.e. the members a spanning entry
 * stands in for on the timeline canvas (see canvasEvents in TimelineView.tsx), in date order.
 *
 * Derived, never hand-maintained: membership lives in exactly one place (the members' own
 * `collapsedInto`), so adding, removing or re-pointing a member updates this list for free and the
 * article can never drift out of step with what the canvas actually hides. Generic by construction
 * too — no event id appears here, so any future spanning entry gets the same index automatically.
 *
 * This matters because the members have no mark of their own on the timeline at any zoom: for a
 * reader who tapped the one mark drawn for AD 27-30, this list IS the way into the articles it
 * covers. It follows that an event promoted back OUT of the collapse should drop off the list —
 * The Crucifixion and The Resurrection have marks of their own again, so listing them here as
 * things hidden inside the span would be false. They are not lost from the article: the prose above
 * the list still narrates them in sequence and auto-links them by title. Deriving the list is what
 * makes that correction automatic; a hand-written list would still be claiming to hide them. */
function collapsedMembersOf(id: string): TimelineEvent[] {
  const index = new Map(timelineEvents.map((e, i) => [e.id, i]));
  return timelineEvents
    .filter((e) => e.collapsedInto === id)
    // Year first, then the order the events are written in timelineEvents.ts. The second half is
    // load-bearing, not a stable-sort formality: a dozen of these share a single year (all of
    // Passion Week is AD 30), and any tiebreak on the data itself — title, endYear — puts the
    // Resurrection before the Crucifixion. The source array is authored in narrative order, so it
    // is the only sequence within a year that reads correctly.
    .sort((a, b) => a.startYear - b.startYear || (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0));
}

const CERTAINTY_BADGES: Record<TimelineDateCertainty, string | null> = {
  firm: null,
  traditional: "traditional date",
  disputed: "date disputed — see note",
  legendary: "legendary — see note",
};

export default function TimelineEventPanel({
  event: headerTimelineEvent,
  onBack,
  onClose,
  onSelectVerse,
  onSelectLocation,
  onSelectPoi,
  onSelectPerson,
  onSelectTopic,
  onSelectTimelineEvent,
  expand,
  style,
}: TimelineEventPanelProps) {
  // The bundle holds only the header (lib/articleBodySpec.ts); the body is fetched, entitlement-checked,
  // from get_article_body() (sql/061). Called before the early return: hooks run on every render.
  const bodyState = useArticleBody("event", headerTimelineEvent?.id, bundleHashOf(headerTimelineEvent));
  const event = headerTimelineEvent && bodyState.status === "ready" ? mergeBody(headerTimelineEvent, bodyState.body) : headerTimelineEvent;
  if (!event) return null;

  const certaintyBadge = CERTAINTY_BADGES[event.dateCertainty];
  // Article paragraphs are blank-line separated (see TimelineEvent.article in types.ts).
  const paragraphs = event.article
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const hasReferences = (event.scriptureRefs?.length ?? 0) > 0 || (event.externalRefs?.length ?? 0) > 0;
  // Empty for the overwhelming majority of events — only a spanning entry has members.
  const collapsedMembers = collapsedMembersOf(event.id);
  const memberSummaries = bodyState.status === "ready" ? (bodyState.body.__extras?.memberSummaries ?? {}) : {};
  const hasBody = paragraphs.length > 0 || collapsedMembers.length > 0 || Boolean(event.datingNotes);
  /** Shared by every LinkedVerseText below — the same auto-link mechanism the other detail panels
   * use, so people/places/topics/events mentioned in the text link automatically. */
  const linkHandlers = {
    onSelectLocation,
    onSelectPoi,
    onSelectPerson,
    onSelectTopic,
    onSelectTimelineEvent,
    onSelectVerse,
    excludeId: event.id,
  };

  return (
    <div className={`location-panel person-panel ${expand ? "panel-expand" : ""}`} style={expand ? undefined : style}>
      <ArticleHeader title={event.title} subtitle={event.era} onBack={onBack} onClose={onClose} titleAdornment={<ArticleReadCheck kind="event" id={event.id} />} />
      <p className="alt-names date-with-pill">
        <span>{event.dateLabel}</span>
        {certaintyBadge && <span className="person-tier-tag">{certaintyBadge}</span>}
      </p>
      {event.youngEarthDate && <YoungEarthDateNote onSelectTopic={onSelectTopic} />}
      {/* Everything from here down is the article body: members only (sql/061). */}
      <ArticleBodyGate state={bodyState} title={headerTimelineEvent?.title} outline={outlineOfHeader(headerTimelineEvent)}>
        {() => (
          <>
      <Snapshot>
        <p className="person-summary">{event.summary}</p>
      </Snapshot>

      {hasBody && (
        <DigDeeper>
          <div className="history-section">
            <div className="history-field">
              {paragraphs.map((paragraph, pi) => (
                <p key={pi}>
                  <LinkedVerseText text={paragraph} {...linkHandlers} />
                </p>
              ))}
            </div>

            {/* The index of everything this entry stands in for. Each row opens that event's own full
                article through the same onSelectTimelineEvent the auto-linked mentions in the prose
                above use, so the caller's existing back trail (goBackInDetails in the Details column,
                the overlay's own Back inside Timeline mode) carries the reader home unchanged. */}
            {collapsedMembers.length > 0 && (
              <div className="history-field">
                <h5>Events included in this entry</h5>
                <ul>
                  {collapsedMembers.map((member) => (
                    <li key={member.id}>
                      <button
                        type="button"
                        className="verse-location-link"
                        onClick={() => onSelectTimelineEvent(member.id)}
                      >
                        {member.title}
                      </button>{" "}
                      <span className="ruler-period">{member.dateLabel}</span>
                      {/* Members' summaries are body text: they arrive inside this entry's body (articleBodySpec BodyExtras). */}
                      <p>{memberSummaries[member.id] ?? ""}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {event.datingNotes && (
              <div className="history-field">
                <h5>Dating</h5>
                <p>
                  <LinkedVerseText text={event.datingNotes} {...linkHandlers} />
                </p>
              </div>
            )}
          </div>
        </DigDeeper>
      )}

      {hasReferences && (
        <div className="sources-section">
          <h4>References</h4>
          <ul>
            {(event.scriptureRefs ?? []).map((ref) => (
              <li key={ref}>
                {onSelectVerse ? (
                  <button type="button" className="verse-location-link" onClick={() => onSelectVerse(ref)}>
                    {ref}
                  </button>
                ) : (
                  ref
                )}
              </li>
            ))}
            {(event.externalRefs ?? []).map((ref) =>
              /^https?:\/\//.test(ref) ? (
                <li key={ref}>
                  <a href={ref} target="_blank" rel="noopener noreferrer">
                    {ref}
                  </a>
                </li>
              ) : (
                <li key={ref}>{ref}</li>
              )
            )}
          </ul>
        </div>
      )}

      {/* Linkable further reading, kept below References so the bibliographic externalRefs above
          stay the primary "how we know this" list. Same markup/classes as the Further Reading
          section in PersonPanel and TopicPanel. */}
      {event.sources && event.sources.length > 0 && (
        <div className="sources-section">
          <h4>Further Reading</h4>
          <ul>
            {event.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.label}
                </a>
                {s.note && (
                  <span style={{ color: "var(--text-muted)", fontSize: "0.92em" }}> {s.note}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ArticleReadToggle kind="event" id={event.id} />
          </>
        )}
      </ArticleBodyGate>
    </div>
  );
}
