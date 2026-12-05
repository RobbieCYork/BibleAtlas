import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { GuestPromptCard } from "./GuestPrompt";
import { GUEST_PROMPTS } from "../lib/accountPrompt";
import { askToJoinChurch, humanizeChurchFriendsError } from "../lib/churchFriends";
import { invalidateMyChurches } from "../lib/churchApi";
import {
  CHURCH_DIRECTORY_MIN,
  CHURCH_LISTING_LABEL,
  CHURCH_LISTING_NOTE,
  claimMailto,
  fetchChurchDirectoryMembers,
  fetchChurchDirectoryProfile,
  fetchMyChurchListing,
  placeLine,
  searchChurchDirectory,
  setMyChurchListing,
  telHref,
  useChurchDirectoryAvailable,
  websiteHref,
  websiteLabel,
  type DirectoryHit,
  type DirectoryMember,
  type DirectoryProfile,
} from "../lib/churchDirectory";
import "./ChurchDirectory.css";

/** Light or dark tile for each logo url, decided once per page. */
const logoTone = new Map<string, "light" | "dark">();

/** Many church logos are white on a transparent background, which vanishes on a white tile. Sample
 * the loaded image (our own origin, so the canvas is readable) and give a mostly-light logo a dark
 * tile. Anything that cannot be measured keeps the default light tile. */
function measureTone(img: HTMLImageElement): "light" | "dark" {
  try {
    const n = 32;
    const canvas = document.createElement("canvas");
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return "light";
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    let weight = 0;
    let lum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      if (a < 0.12) continue;
      lum += a * ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
      weight += a;
    }
    if (weight < 4) return "light";
    return lum / weight > 0.78 ? "dark" : "light";
  } catch {
    return "light";
  }
}

/** A church's logo, or the church icon when there is none or it fails to load. */
function ChurchLogo({ url, size = "sm" }: { url: string | null; size?: "sm" | "lg" }) {
  const [broken, setBroken] = useState(false);
  const [tone, setTone] = useState<"light" | "dark">(() => (url && logoTone.get(url)) || "light");
  return (
    <span className={`church-dir-logo church-dir-logo-${size} church-dir-logo-${tone}`} aria-hidden="true" data-logo-tone={tone}>
      {url && !broken ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          onLoad={(e) => {
            const known = logoTone.get(url);
            const t = known ?? measureTone(e.currentTarget);
            logoTone.set(url, t);
            setTone(t);
          }}
        />
      ) : (
        <Icon name="church" />
      )}
    </span>
  );
}

/* ============================================================================
 * Search: the first thing on Social -> Church. Name, city or state.
 * ========================================================================== */
export function ChurchDirectorySearch({
  canJoin,
  onOpenListing,
  onJoined,
}: {
  /** A full account. Guests and signed-out visitors can search and read, not join. */
  canJoin: boolean;
  onOpenListing: (slug: string) => void;
  /** A user-registered church joined (or asked to join) from a result row. */
  onJoined?: () => void;
}) {
  const available = useChurchDirectoryAvailable();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DirectoryHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const seq = useRef(0);

  // Search as you type, after a short pause.
  useEffect(() => {
    if (available !== true) return;
    const q = query.trim();
    if (q.length < CHURCH_DIRECTORY_MIN) {
      setResults(null);
      return;
    }
    const mine = ++seq.current;
    const t = window.setTimeout(async () => {
      setSearching(true);
      try {
        const rows = await searchChurchDirectory(q);
        if (mine === seq.current) {
          setResults(rows);
          setMessage(null);
        }
      } catch {
        if (mine === seq.current) setMessage("Couldn't search just now. Try again.");
      }
      if (mine === seq.current) setSearching(false);
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, available]);

  if (available !== true) return null;

  const ask = async (hit: DirectoryHit) => {
    setMessage(null);
    try {
      const r = await askToJoinChurch(hit.pickKey);
      setResults((list) =>
        list?.map((x) => (x.pickKey === hit.pickKey ? { ...x, myStatus: r.joined ? "member" : "pending" } : x)) ?? list,
      );
      setMessage(r.joined ? `You're in ${r.churchName}.` : `Asked to join ${r.churchName}. One of its admins will approve it.`);
      onJoined?.();
    } catch (e) {
      setMessage(humanizeChurchFriendsError(e));
    }
  };

  return (
    <div className="church-dir-search" data-church-directory-search>
      <label className="church-dir-search-label" htmlFor="church-dir-search-input">
        Find your church
      </label>
      <input
        id="church-dir-search-input"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Church name, city or state"
        autoComplete="off"
        enterKeyHint="search"
      />
      {searching && results === null && <p className="comment-status">Searching…</p>}
      {message && <p className="comment-status">{message}</p>}
      {results && results.length === 0 && !searching && (
        <p className="comment-status">
          No church matches that yet.{canJoin ? " You can register it below." : ""}
        </p>
      )}
      {results && results.length > 0 && (
        <ul className="friends-list church-dir-results">
          {results.map((r) => {
            const sub = [placeLine(r), r.denomination].filter(Boolean).join(" · ");
            const open = r.listed && r.slug ? () => onOpenListing(r.slug as string) : undefined;
            return (
              <li
                key={r.pickKey}
                className={`friends-list-item church-dir-row ${open ? "friends-list-item-clickable" : ""}`}
                onClick={open}
                role={open ? "button" : undefined}
                tabIndex={open ? 0 : undefined}
                onKeyDown={
                  open
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          open();
                        }
                      }
                    : undefined
                }
                data-church-slug={r.slug ?? undefined}
              >
                <ChurchLogo url={r.logoUrl} />
                <span className="church-dir-who">
                  <span className="church-dir-name">{r.name}</span>
                  {sub && <span className="church-dir-sub">{sub}</span>}
                </span>
                {r.myStatus === "member" ? (
                  <span className="church-dir-state">Member</span>
                ) : r.myStatus === "pending" ? (
                  <span className="church-dir-state">Requested</span>
                ) : open ? (
                  <span className="church-dir-chevron" aria-hidden="true">›</span>
                ) : canJoin ? (
                  <button
                    type="button"
                    className="church-friends-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      void ask(r);
                    }}
                  >
                    Ask to join
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ============================================================================
 * One church's page.
 * ========================================================================== */
export function ChurchListingView({
  slug,
  canJoin,
  onOpenMyChurch,
}: {
  slug: string;
  canJoin: boolean;
  /** Opens the member view (sermons, members) of a church the person has just joined or is in. */
  onOpenMyChurch?: (churchId: string) => void;
}) {
  const [profile, setProfile] = useState<DirectoryProfile | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<DirectoryMember[] | null>(null);
  const [joining, setJoining] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [listed, setListed] = useState<boolean | null>(null);
  const [savingListed, setSavingListed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchChurchDirectoryProfile(slug)
      .then((p) => !cancelled && setProfile(p))
      .catch(() => !cancelled && setError("Couldn't load this church just now."));
    if (canJoin) {
      fetchChurchDirectoryMembers(slug)
        .then((m) => !cancelled && setMembers(m))
        .catch(() => !cancelled && setMembers([]));
      fetchMyChurchListing()
        .then((v) => !cancelled && setListed(v))
        .catch(() => !cancelled && setListed(null));
    }
    return () => {
      cancelled = true;
    };
  }, [slug, canJoin, nonce]);

  if (error) return <p className="auth-status auth-error">{error}</p>;
  if (profile === undefined) return <p className="bible-status">Loading…</p>;
  if (profile === null) return <p className="comment-status">This church isn't listed any more.</p>;

  const join = async () => {
    setJoining(true);
    setMessage(null);
    try {
      const r = await askToJoinChurch(profile.pickKey);
      invalidateMyChurches();
      setMessage(r.joined ? `You're in ${r.churchName}.` : `Asked to join ${r.churchName}. One of its admins will approve it.`);
      setNonce((n) => n + 1);
    } catch (e) {
      setMessage(humanizeChurchFriendsError(e));
    }
    setJoining(false);
  };

  const toggleListed = async () => {
    if (listed === null) return;
    const next = !listed;
    setSavingListed(true);
    setListed(next);
    try {
      await setMyChurchListing(next);
      setNonce((n) => n + 1);
    } catch {
      setListed(!next);
      setMessage("Couldn't save that. Try again.");
    }
    setSavingListed(false);
  };

  const tel = telHref(profile.phone);
  const web = websiteHref(profile.website);
  const street = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(", ");
  const cityLine = [placeLine(profile), profile.postalCode].filter(Boolean).join(" ");
  // The research files carry a whole address in one line; don't print the city twice.
  const address = street && profile.city && street.includes(profile.city) ? street : [street, cityLine].filter(Boolean).join(", ");

  return (
    <div className="church-dir-profile" data-church-listing={profile.slug}>
      <div className="church-dir-head">
        <ChurchLogo url={profile.logoUrl} size="lg" />
        <div className="church-dir-head-text">
          <h3 className="church-dir-title">{profile.name}</h3>
          {(profile.denomination || placeLine(profile)) && (
            <p className="church-dir-sub">{[profile.denomination, placeLine(profile)].filter(Boolean).join(" · ")}</p>
          )}
        </div>
      </div>

      <div className="church-dir-actions">
        {profile.myStatus === "member" ? (
          <>
            <span className="church-dir-state">You're a member</span>
            {profile.churchId && onOpenMyChurch && (
              <button type="button" className="church-friends-btn" onClick={() => onOpenMyChurch(profile.churchId as string)}>
                Open sermons &amp; members
              </button>
            )}
          </>
        ) : profile.myStatus === "pending" ? (
          <span className="church-dir-state">Request sent</span>
        ) : canJoin ? (
          <button type="button" className="church-friends-btn church-friends-btn-solid church-dir-join" onClick={() => void join()} disabled={joining}>
            {joining ? "…" : profile.openJoin ? "Join this church" : "Ask to join"}
          </button>
        ) : (
          <GuestPromptCard message={GUEST_PROMPTS.church} />
        )}
      </div>
      {message && <p className="comment-status">{message}</p>}

      <dl className="church-dir-facts">
        {profile.leadPastor && (
          <div>
            <dt>Lead pastor</dt>
            <dd>{profile.leadPastor}</dd>
          </div>
        )}
        {address && (
          <div>
            <dt>Address</dt>
            <dd>{address}</dd>
          </div>
        )}
        {profile.phone && (
          <div>
            <dt>Phone</dt>
            <dd>
              {tel ? (
                <a href={tel}>
                  <Icon name="phone" inline /> {profile.phone}
                </a>
              ) : (
                profile.phone
              )}
            </dd>
          </div>
        )}
        {web && (
          <div>
            <dt>Website</dt>
            <dd>
              <a href={web} target="_blank" rel="noopener noreferrer">
                <Icon name="globe" inline /> {websiteLabel(profile.website)}
              </a>
            </dd>
          </div>
        )}
        {profile.serviceTimes && (
          <div>
            <dt>Services</dt>
            <dd>{profile.serviceTimes}</dd>
          </div>
        )}
      </dl>
      {profile.about && <p className="church-dir-about">{profile.about}</p>}

      <section className="church-dir-members">
        <h4>
          Capstone members who attend{profile.listedMemberCount > 0 ? ` (${profile.listedMemberCount})` : ""}
        </h4>
        {!canJoin ? (
          <p className="church-friends-note">
            {profile.listedMemberCount > 0
              ? "Make a free account to see who they are."
              : "No one has chosen to be listed here yet."}
          </p>
        ) : members === null ? (
          <p className="bible-status">Loading…</p>
        ) : members.length === 0 ? (
          <p className="church-friends-note">No one has chosen to be listed here yet.</p>
        ) : (
          <ul className="friends-list church-dir-member-list">
            {members.map((m) => (
              <li key={m.userId} className="friends-list-item">
                <span className="auth-avatar" aria-hidden="true">
                  {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : <Icon name="people" />}
                </span>
                <span className="church-dir-name">
                  {m.displayName}
                  {m.isMe && <span className="group-role-badge">You</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canJoin && profile.myStatus === "member" && listed !== null && (
          <label className="church-friends-toggle church-dir-listed-toggle">
            <input type="checkbox" checked={listed} disabled={savingListed} onChange={() => void toggleListed()} />
            <span>
              {CHURCH_LISTING_LABEL}
              <span className="church-friends-note church-dir-toggle-note">{CHURCH_LISTING_NOTE}</span>
            </span>
          </label>
        )}
      </section>

      <p className="church-dir-claim">
        <a href={claimMailto(profile)}>Is this your church? Claim or correct this listing</a>
      </p>
    </div>
  );
}

/* ============================================================================
 * The profile privacy setting. Saves on tap, like PhoneLookupSetting.
 * ========================================================================== */
export function ChurchListingSetting() {
  const available = useChurchDirectoryAvailable();
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (available !== true) return;
    let cancelled = false;
    fetchMyChurchListing()
      .then((v) => !cancelled && setOn(v))
      .catch(() => !cancelled && setOn(null));
    return () => {
      cancelled = true;
    };
  }, [available]);

  if (available !== true || on === null) return null;

  const toggle = async () => {
    const next = !on;
    setSaving(true);
    setError(null);
    setOn(next);
    try {
      await setMyChurchListing(next);
    } catch {
      setOn(!next);
      setError("Couldn't save that. Try again.");
    }
    setSaving(false);
  };

  return (
    <div className="church-dir-setting" data-church-listing-setting>
      <label className="my-notes-public-toggle">
        <input type="checkbox" checked={on} disabled={saving} onChange={() => void toggle()} />
        <Icon name="church" inline /> {CHURCH_LISTING_LABEL}
      </label>
      <p className="profile-field-hint">{CHURCH_LISTING_NOTE}</p>
      {error && <p className="auth-status auth-error">{error}</p>}
    </div>
  );
}
