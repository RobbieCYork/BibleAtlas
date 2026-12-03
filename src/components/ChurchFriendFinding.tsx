import { useEffect, useMemo, useState } from "react";
import Icon from "./Icon";
import { supabase } from "../lib/supabase";
import {
  CHURCH_SEARCH_MIN,
  askToJoinChurch,
  fetchMyChurchFinding,
  humanizeChurchFriendsError,
  listChurchPeople,
  searchChurches,
  setChurchFindable,
  useChurchFriendsAvailable,
  type ChurchPerson,
  type ChurchPick,
  type MyChurchFinding,
} from "../lib/churchFriends";
import "./ChurchFriendFinding.css";

export const CHURCH_FIND_ME_LABEL = "Let people from my church find me";
export const CHURCH_FIND_ME_NOTE =
  "Off unless you turn it on. Only members of your church on Capstone Bible who turned it on too can see you here: your name and photo, nothing else.";

interface Props {
  mode: "profile" | "friends";
  userId: string;
  /** The free-text church from the profile / sign-up. Only pre-fills the search; never decides access. */
  suggestedName?: string | null;
  /** Friends mode: sends a friend request, resolves to the sentence to show. */
  onSendRequest?: (userId: string) => Promise<string>;
  /** Opens Social → Church, where a church can be registered. */
  onOpenChurch?: () => void;
}

function place(c: { city: string | null; region: string | null }) {
  return [c.city, c.region].filter(Boolean).join(", ");
}

/** "Let people from my church find me" and, in Find Friends, the people from your church who said
 * the same (sql/065). Draws nothing until the database step is applied. */
export default function ChurchFriendFinding({ mode, userId, suggestedName, onSendRequest, onOpenChurch }: Props) {
  const available = useChurchFriendsAvailable();
  const [churches, setChurches] = useState<MyChurchFinding[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busyChurch, setBusyChurch] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [people, setPeople] = useState<ChurchPerson[] | null>(null);
  const [filter, setFilter] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [rowStatus, setRowStatus] = useState<Record<string, string>>({});
  const [reloadNonce, setReloadNonce] = useState(0);

  // --- the picker (only when you are in no church yet)
  const [profileChurch, setProfileChurch] = useState<string | null>(suggestedName ?? null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ChurchPick[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [autoSearched, setAutoSearched] = useState(false);

  useEffect(() => {
    if (available !== true) return;
    let cancelled = false;
    fetchMyChurchFinding()
      .then((rows) => {
        if (!cancelled) {
          setChurches(rows ?? []);
          setLoadError(false);
        }
      })
      .catch(() => !cancelled && setLoadError(true));
    return () => {
      cancelled = true;
    };
  }, [available, reloadNonce]);

  const anyFindable = !!churches?.some((c) => c.findable);

  useEffect(() => {
    if (mode !== "friends" || !anyFindable) {
      setPeople(null);
      return;
    }
    let cancelled = false;
    listChurchPeople()
      .then((rows) => !cancelled && setPeople(rows))
      .catch(() => !cancelled && setPeople([]));
    return () => {
      cancelled = true;
    };
  }, [mode, anyFindable, reloadNonce]);

  // Friends mode has no profile in hand: read the caller's own free-text church (own row only).
  useEffect(() => {
    if (suggestedName !== undefined) {
      setProfileChurch(suggestedName);
      return;
    }
    if (available !== true || churches === null || churches.length > 0) return;
    let cancelled = false;
    void supabase
      .from("profiles")
      .select("church")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setProfileChurch(((data as { church?: string | null } | null)?.church ?? null) || null);
      });
    return () => {
      cancelled = true;
    };
  }, [suggestedName, available, churches, userId]);

  const runSearch = async (q: string) => {
    if (q.trim().length < CHURCH_SEARCH_MIN) {
      setResults(null);
      setMessage(`Type at least ${CHURCH_SEARCH_MIN} letters of your church's name.`);
      return;
    }
    setSearching(true);
    setMessage(null);
    try {
      setResults(await searchChurches(q));
    } catch {
      setResults(null);
      setMessage("Couldn't search just now. Try again.");
    }
    setSearching(false);
  };

  // Offer the church typed at sign-up: search for it once, so a match is one tap away.
  useEffect(() => {
    if (autoSearched || churches === null || churches.length > 0) return;
    const name = (profileChurch ?? "").trim();
    if (name.length < CHURCH_SEARCH_MIN) return;
    setAutoSearched(true);
    setQuery(name);
    void runSearch(name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [churches, profileChurch, autoSearched]);

  const peopleShown = useMemo(() => {
    if (!people) return [];
    const seen = new Set<string>();
    const f = filter.trim().toLowerCase();
    return people.filter((p) => {
      if (seen.has(p.userId)) return false;
      seen.add(p.userId);
      return !f || p.displayName.toLowerCase().includes(f);
    });
  }, [people, filter]);

  if (available !== true) return null;
  if (loadError) {
    return mode === "friends" ? (
      <div className="friends-section church-friends">
        <h4>People from my church</h4>
        <p className="comment-status">Couldn't load this just now.</p>
      </div>
    ) : null;
  }
  if (churches === null) return null;

  const toggle = async (c: MyChurchFinding) => {
    const next = !c.findable;
    setBusyChurch(c.churchId);
    setMessage(null);
    setChurches((list) => list?.map((x) => (x.churchId === c.churchId ? { ...x, findable: next } : x)) ?? list);
    try {
      await setChurchFindable(c.churchId, next);
      setReloadNonce((n) => n + 1);
    } catch (e) {
      setChurches((list) => list?.map((x) => (x.churchId === c.churchId ? { ...x, findable: c.findable } : x)) ?? list);
      setMessage(humanizeChurchFriendsError(e));
    }
    setBusyChurch(null);
  };

  const ask = async (pick: ChurchPick) => {
    setMessage(null);
    try {
      const r = await askToJoinChurch(pick.pickKey);
      if (r.joined) {
        setMessage(`You're in ${r.churchName}.`);
        setResults(null);
        setReloadNonce((n) => n + 1);
      } else {
        setResults((list) => list?.map((x) => (x.pickKey === pick.pickKey ? { ...x, myStatus: "pending" } : x)) ?? list);
        setMessage(`Asked to join ${r.churchName}. One of its admins will approve it, then you can turn this on.`);
      }
    } catch (e) {
      setMessage(humanizeChurchFriendsError(e));
    }
  };

  const add = async (p: ChurchPerson) => {
    if (!onSendRequest) return;
    setConfirmId(null);
    setRowStatus((s) => ({ ...s, [p.userId]: "…" }));
    const outcome = await onSendRequest(p.userId);
    setRowStatus((s) => ({ ...s, [p.userId]: outcome }));
    if (/sent/i.test(outcome)) setPeople((list) => list?.map((x) => (x.userId === p.userId ? { ...x, relation: "sent" } : x)) ?? list);
  };

  const multi = churches.length > 1;

  return (
    <div className={`church-friends church-friends-${mode} ${mode === "friends" ? "friends-section" : ""}`} data-church-friends={mode}>
      {mode === "friends" ? (
        <h4>People from my church</h4>
      ) : (
        <h4 className="profile-view-section-heading">Find friends from my church</h4>
      )}

      {churches.length === 0 ? (
        <div className="church-friends-picker">
          <p className="church-friends-note">
            Join your church on Capstone Bible to find people from it.
          </p>
          <form
            className="friends-add-form church-friends-search"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
          >
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setResults(null);
              }}
              placeholder="Search churches by name"
              aria-label="Search churches by name"
            />
            <button type="submit" disabled={searching || !query.trim()}>
              {searching ? "…" : "Search"}
            </button>
          </form>
          {results && results.length === 0 && <p className="comment-status">No church by that name yet.</p>}
          {results && results.length > 0 && (
            <ul className="friends-list church-friends-results">
              {results.map((r) => (
                <li key={r.pickKey} className="friends-list-item church-friends-row">
                  <span className="church-friends-who">
                    <span className="church-friends-name">
                      <Icon name="church" inline /> {r.name}
                    </span>
                    {(place(r) || r.denomination) && (
                      <span className="church-friends-sub">{[place(r), r.denomination].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                  {r.myStatus === "member" ? (
                    <span className="church-friends-state">Member</span>
                  ) : r.myStatus === "pending" ? (
                    <span className="church-friends-state">Requested</span>
                  ) : (
                    <button type="button" className="church-friends-btn" onClick={() => void ask(r)}>
                      Ask to join
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {onOpenChurch && (
            <p className="church-friends-note">
              Not here?{" "}
              <button type="button" className="church-friends-link" onClick={onOpenChurch}>
                Register your church
              </button>
            </p>
          )}
        </div>
      ) : (
        <>
          {churches.map((c) => (
            <label key={c.churchId} className="church-friends-toggle">
              <input type="checkbox" checked={c.findable} disabled={busyChurch === c.churchId} onChange={() => void toggle(c)} />
              <span>
                {CHURCH_FIND_ME_LABEL}
                {multi || mode === "profile" ? <span className="church-friends-church"> ({c.name})</span> : null}
              </span>
            </label>
          ))}
          <p className="church-friends-note">{CHURCH_FIND_ME_NOTE}</p>
        </>
      )}

      {message && <p className="comment-status">{message}</p>}

      {mode === "friends" && churches.length > 0 && !anyFindable && (
        <p className="church-friends-note">Turn it on to see who from your church is here.</p>
      )}

      {mode === "friends" && anyFindable && people === null && <p className="comment-status">Loading…</p>}
      {mode === "friends" && anyFindable && people && people.length === 0 && (
        <p className="church-friends-note">
          No one else from your church has turned this on yet. Send them your invite link below.
        </p>
      )}
      {mode === "friends" && people && people.length > 0 && (
        <>
          {people.length > 6 && (
            <input
              type="search"
              className="church-friends-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search people from my church"
              aria-label="Search people from my church"
            />
          )}
          <ul className="friends-list church-friends-people">
            {peopleShown.map((p) => (
              <li key={p.userId} className="friends-list-item church-friends-row">
                <span className="auth-avatar" aria-hidden="true">
                  {p.avatarUrl ? <img src={p.avatarUrl} alt="" /> : p.displayName.charAt(0).toUpperCase()}
                </span>
                <span className="church-friends-who">
                  <span className="church-friends-name">{p.displayName}</span>
                  {multi && <span className="church-friends-sub">{p.churchName}</span>}
                  {rowStatus[p.userId] && rowStatus[p.userId] !== "…" && (
                    <span className="church-friends-sub">{rowStatus[p.userId]}</span>
                  )}
                </span>
                {p.relation === "sent" ? (
                  <span className="church-friends-state">Requested</span>
                ) : p.relation === "received" ? (
                  <span className="church-friends-state">Asked you</span>
                ) : (
                  confirmId !== p.userId && (
                    <button
                      type="button"
                      className="church-friends-btn"
                      disabled={rowStatus[p.userId] === "…"}
                      onClick={() => setConfirmId(p.userId)}
                    >
                      {rowStatus[p.userId] === "…" ? "…" : "Add friend"}
                    </button>
                  )
                )}
                {confirmId === p.userId && p.relation !== "sent" && p.relation !== "received" && (
                  <div className="church-friends-confirm" role="group" aria-label={`Confirm friend request to ${p.displayName}`}>
                    <span>Send a friend request to {p.displayName}?</span>
                    <div className="church-friends-confirm-actions">
                      <button type="button" className="church-friends-btn church-friends-btn-solid" onClick={() => void add(p)}>
                        Send request
                      </button>
                      <button type="button" className="church-friends-btn" onClick={() => setConfirmId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
            {peopleShown.length === 0 && <li className="comment-status">No one by that name.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
