import { useEffect, useRef, useState } from "react";
import { isSearchablePeopleQuery, searchPeopleByName, type PersonMatch } from "../lib/supabase";
import { rememberSearchCard } from "../lib/friendships";
import Icon from "./Icon";
import InviteActions from "./InviteActions";
import { contactKindOf, lookupPersonByContact } from "../lib/profilePrivacy";

interface PeopleSearchBarProps {
  /** The signed-in account — filtered out of its own results, which are never useful. */
  viewerId: string;
  onSelect: (personId: string) => void;
}

/** Header search bar for My Profile mode — searches PEOPLE, not Scripture.
 *
 * My Profile is a full-area takeover that leaves the panels underneath mounted, so before this
 * existed the header fell through to whichever panel was last active and painted Bible's "Search
 * Scripture…" (or Map's/Notes') bar over a profile page it had nothing to do with — the same
 * class of leak Games had. Rather than just blanking the header there, this gives the profile the
 * search it should always have had.
 *
 * Deliberately reuses the same `find_users_by_display_name` RPC the Friends panel's "Search People"
 * form already calls — through lib/supabase's searchPeopleByName(), which is now the single call
 * site — so discovery stays governed by exactly one rule in exactly one place:
 * profiles.discoverable_by_name ("Let people find me by searching my name" in the profile editor).
 * Nothing here can surface someone who has opted out, and no new query or policy was added to make
 * this work. A result carries a name and a photo and nothing else.
 *
 * Same dropdown-as-you-type idiom (`.search-bar` / `.search-results`) as SearchBar and
 * TimelineSearchBar, but the results come from the network, so the query is debounced and each
 * in-flight request is tagged so a slow early response can't overwrite a fast later one.
 */
export default function PeopleSearchBar({ viewerId, onSelect }: PeopleSearchBarProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PersonMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const requestId = useRef(0);
  /** Exact email / phone lookups run on Enter, not per keystroke: each one counts against the
   * server's rate limit (sql/060), and a half-typed address is not a lookup. */
  const kind = contactKindOf(query);
  const [contactState, setContactState] = useState<"idle" | "searching" | "none" | "rate_limited" | "error">("idle");

  const runContactLookup = async () => {
    if (!kind) return;
    setContactState("searching");
    const id = ++requestId.current;
    const result = await lookupPersonByContact(query);
    if (id !== requestId.current) return;
    if (result.status === "found") {
      setContactState("idle");
      setResults([
        {
          id: result.person.id,
          display_name: result.person.display_name ?? "A Capstone member",
          avatar_url: result.person.avatar_url,
        },
      ]);
      return;
    }
    setResults([]);
    setContactState(result.status);
  };

  useEffect(() => {
    const q = query.trim();
    setContactState("idle");
    if (contactKindOf(q)) {
      setResults([]);
      setSearching(false);
      return;
    }
    // Rejects the too-short AND the LIKE-wildcard-only ("%%") queries — see isSearchablePeopleQuery.
    if (!isSearchablePeopleQuery(q)) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      const rows = await searchPeopleByName(q, viewerId);
      // A response from a query the reader has already typed past is stale — drop it.
      if (id !== requestId.current) return;
      setResults(rows);
      setSearching(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, viewerId]);

  const handleSelect = (person: PersonMatch) => {
    rememberSearchCard(person);
    onSelect(person.id);
    setOpen(false);
    setQuery("");
    setResults([]);
  };

  return (
    <div className="search-bar">
      <span className="search-bar-icon" aria-hidden="true">
        <Icon name="players" />
      </span>
      <input
        type="text"
        placeholder="Search people"
        aria-label="Search people by name, email or phone"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && kind) {
            e.preventDefault();
            runContactLookup();
          }
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && kind && (
        <ul className="search-results" onMouseDown={(e) => e.preventDefault()}>
          {results.length > 0 ? (
            results.map((p) => (
              <li key={p.id} className="people-search-result" onMouseDown={() => handleSelect(p)}>
                <span className="auth-avatar" aria-hidden="true">
                  {p.avatar_url ? <img src={p.avatar_url} alt="" /> : p.display_name.charAt(0).toUpperCase()}
                </span>
                <span className="search-result-name">{p.display_name}</span>
              </li>
            ))
          ) : contactState === "searching" ? (
            <li className="search-results-empty">Searching…</li>
          ) : contactState === "none" ? (
            <li className="search-results-empty">
              No one found
              <InviteActions userId={viewerId} contact={query} kind={kind} />
            </li>
          ) : contactState === "rate_limited" ? (
            <li className="search-results-empty">Too many searches for a while. Try again in a few minutes.</li>
          ) : contactState === "error" ? (
            <li className="search-results-empty">Couldn't search just now — try again.</li>
          ) : (
            <li className="people-search-result" onMouseDown={() => runContactLookup()}>
              <Icon name="search" inline /> Find this {kind === "email" ? "email address" : "phone number"} (Enter)
            </li>
          )}
        </ul>
      )}
      {open && !kind && isSearchablePeopleQuery(query) && (
        <ul className="search-results">
          {searching ? (
            <li className="search-results-empty">Searching…</li>
          ) : results.length > 0 ? (
            results.map((p) => (
              <li key={p.id} className="people-search-result" onMouseDown={() => handleSelect(p)}>
                <span className="auth-avatar" aria-hidden="true">
                  {p.avatar_url ? <img src={p.avatar_url} alt="" /> : p.display_name.charAt(0).toUpperCase()}
                </span>
                <span className="search-result-name">{p.display_name}</span>
              </li>
            ))
          ) : (
            <li className="search-results-empty">No one found by that name</li>
          )}
        </ul>
      )}
    </div>
  );
}
