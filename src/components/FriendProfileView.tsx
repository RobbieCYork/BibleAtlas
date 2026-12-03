import { useEffect, useState } from "react";
import { supabase, displayFor, fetchProfileCards, formatJoinDate, type Profile } from "../lib/supabase";
import ReadingProgressGrid from "./ReadingProgressGrid";
import PostsFeed from "./PostsFeed";
import SocialHeader from "./SocialHeader";
import { PROFILE_FIELD_CONFIGS, PROFILE_SECTION_LABELS, ensureUrlProtocol } from "./MyProfileView";
import { ProfileLinksList } from "./ProfileLinks";
import { fetchProfileLinks, type ProfileLink } from "../lib/profileLinks";
import ModerationMenu from "./ModerationMenu";
import Icon from "./Icon";
import { TestingMarker } from "./FeatureRelease";
import { useFeature, SOCIAL_CONNECTIONS_ENABLED } from "../lib/features";
import { relationWith, rememberSearchCard, searchCardFor, sendFriendRequest, type Relation } from "../lib/friendships";
import "./SocialConfirm.css";

interface FriendProfileViewProps {
  friendId: string;
  /** The signed-in account's own id — needed to post a comment as someone. */
  viewerId?: string;
  onBack: () => void;
  /** What a screen reader hears on Back; where it leads depends on who opened the profile. */
  backLabel?: string;
  onMessage: () => void;
  expand?: boolean;
  style?: React.CSSProperties;
  hidden?: boolean;
  /** Called after this screen adds, cancels, answers or removes a friendship, so a list underneath
   * can refresh. */
  onRelationChanged?: () => void;
}

/** Someone else's read-only profile page — from the Friends list, or from the header's people search.
 *
 * What a viewer may see depends on the relationship, and the server already enforces it: a stranger
 * gets no profile card (sql/042), no reading progress and no posts (friend-only RLS). So this page
 * draws the friend-only parts for friends alone, rather than drawing empty ones that read as
 * "has read nothing, has posted nothing". A stranger gets their name, an Add friend button and a
 * line saying what friends can see. Message is offered to friends only: messages are friend-only
 * at the database (messages_insert_friends_only). */
export default function FriendProfileView({ friendId, viewerId, onBack, backLabel = "Back to friends list", onMessage, expand, style, hidden, onRelationChanged }: FriendProfileViewProps) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** null while loading. */
  const [relation, setRelation] = useState<Relation | null>(null);
  const [relationBusy, setRelationBusy] = useState(false);
  const [relationStatus, setRelationStatus] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const loadRelation = async () => {
    if (!viewerId) {
      setRelation({ kind: "none" });
      return;
    }
    // A failed lookup is treated as "not friends": nothing friends-only is drawn on a guess.
    setRelation((await relationWith(viewerId, friendId)) ?? { kind: "none" });
  };

  useEffect(() => {
    setRelation(null);
    setRelationStatus(null);
    setConfirmingRemove(false);
    void loadRelation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendId, viewerId]);

  const relationChanged = async (status: string | null) => {
    setRelationStatus(status);
    setConfirmingRemove(false);
    await loadRelation();
    // The card itself depends on the relationship (sql/042 masks by it), so fetch it again too.
    const [data] = await fetchProfileCards([friendId]);
    // After an unfriend or a cancelled request there is no card any more; keep the name and photo
    // the viewer was just looking at, and nothing else.
    if (!data && profile) rememberSearchCard({ id: friendId, display_name: displayFor(profile), avatar_url: profile.avatar_url });
    setProfile(data ?? null);
    onRelationChanged?.();
  };

  const handleAddFriend = async () => {
    if (!viewerId) return;
    setRelationBusy(true);
    const result = await sendFriendRequest(viewerId, friendId);
    setRelationBusy(false);
    if (!result.ok) {
      setRelationStatus(result.message);
      return;
    }
    await relationChanged("Friend request sent.");
  };

  const handleAnswer = async (status: "accepted" | "declined") => {
    if (relation?.kind !== "incoming") return;
    setRelationBusy(true);
    const { error } = await supabase
      .from("friend_requests")
      .update({ status, responded_at: new Date().toISOString() })
      .eq("id", relation.requestId);
    setRelationBusy(false);
    if (error) {
      setRelationStatus("Couldn't answer that — try again.");
      return;
    }
    await relationChanged(status === "accepted" ? "You're now friends." : "Request declined.");
  };

  /** Cancels a request you sent, or ends a friendship. friend_requests_delete_participant lets either
   * party delete the row; nothing is sent to the other person. */
  const handleDeleteRelation = async (doneMessage: string) => {
    if (relation?.kind !== "friend" && relation?.kind !== "outgoing") return;
    setRelationBusy(true);
    const { error } = await supabase.from("friend_requests").delete().eq("id", relation.requestId);
    setRelationBusy(false);
    if (error) {
      setRelationStatus("Couldn't do that just now — try again.");
      return;
    }
    await relationChanged(doneMessage);
  };
  const postsFeature = useFeature("posts_newsfeed");
  // Only the links this viewer is allowed to see ever arrive — the RLS policy in
  // sql/017_profile_links.sql filters by each row's own visibility, so a private (or friends-only,
  // to a non-friend) link isn't in the response at all. Nothing here needs to hide anything.
  const [links, setLinks] = useState<ProfileLink[]>([]);

  useEffect(() => {
    fetchProfileLinks(friendId).then(setLinks);
  }, [friendId]);

  useEffect(() => {
    setLoaded(false);
    // Masked per viewer by get_profile_cards (sql/042): only the fields this friend's
    // profile_visibility allows ever arrive. The rendering below still checks the toggles too.
    fetchProfileCards([friendId]).then(([data]) => {
      setProfile(data ?? null);
      setLoaded(true);
    });
  }, [friendId]);

  const isFriend = relation?.kind === "friend" || relation?.kind === "self";
  // No card for a stranger (sql/042). The search they were picked from already showed their name and
  // photo, so this shows exactly that and nothing more.
  const searchCard = searchCardFor(friendId);
  const shown: { display_name: string | null; avatar_url: string | null; email: string | null } | null =
    profile ?? (searchCard ? { display_name: searchCard.display_name, avatar_url: searchCard.avatar_url, email: null } : null);
  const shownName = shown ? displayFor(shown) : "Profile";

  return (
    <div className={`friends-panel ${expand ? "panel-expand" : ""} ${hidden ? "bible-panel-hidden" : ""}`} style={expand ? undefined : style}>
      <SocialHeader title={shownName} onBack={onBack} backLabel={backLabel} />

      {(!loaded || relation === null) && <p className="comment-status">Loading…</p>}

      {loaded && relation !== null && !shown && (
        <p className="comment-status">This profile isn't available.</p>
      )}

      {loaded && relation !== null && !profile && shown && (
        <div className="friend-profile-body">
          <div className="friend-profile-header">
            <span className="auth-avatar auth-avatar-lg" aria-hidden="true">
              {shown.avatar_url ? <img src={shown.avatar_url} alt="" /> : shownName.charAt(0).toUpperCase()}
            </span>
            <div>
              <p className="friend-profile-name">{shownName}</p>
            </div>
          </div>
          {SOCIAL_CONNECTIONS_ENABLED && viewerId && (
            <div className="friend-profile-actions">
              {relation.kind === "outgoing" ? (
                <button
                  type="button"
                  className="friend-profile-secondary-button"
                  disabled={relationBusy}
                  onClick={() => handleDeleteRelation("Friend request cancelled.")}
                >
                  Cancel friend request
                </button>
              ) : (
                <button type="button" className="friend-profile-message-button" disabled={relationBusy} onClick={handleAddFriend}>
                  <Icon name="players" inline /> Add friend
                </button>
              )}
              <ModerationMenu
                viewerId={viewerId}
                targetKind="profile"
                targetId={friendId}
                authorId={friendId}
                authorName={shownName}
                excerpt={null}
                context="Profile page"
                onBlocked={onBack}
                className="mod-menu-profile"
              />
            </div>
          )}
          {relationStatus && <p className="comment-status friend-profile-relation-status">{relationStatus}</p>}
          <p className="comment-status friend-profile-private-note">
            {shownName}'s profile, reading progress and posts are shared with their friends only.
          </p>
        </div>
      )}

      {loaded && relation !== null && profile && (
        <div className="friend-profile-body">
          <div className="friend-profile-header">
            <span className="auth-avatar auth-avatar-lg" aria-hidden="true">
              {profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : displayFor(profile).charAt(0).toUpperCase()}
            </span>
            <div>
              <p className="friend-profile-name">{displayFor(profile)}</p>
              {profile.church && (
                <p className="friend-profile-church">
                  {profile.church_website ? (
                    <a href={ensureUrlProtocol(profile.church_website)} target="_blank" rel="noopener noreferrer">
                      {profile.church}
                    </a>
                  ) : (
                    profile.church
                  )}
                </p>
              )}
              {profile.created_at && <p className="friend-profile-joined">Joined {formatJoinDate(profile.created_at)}</p>}
            </div>
          </div>
          {profile.favorite_verse && (
            <p className="friend-profile-verse">
              <Icon name="bible" inline /> Favorite verse: {profile.favorite_verse}
            </p>
          )}
          {profile.bio && <p className="friend-profile-bio">{profile.bio}</p>}
          {/* Only the copy a friend chose to share (sql/060), which get_profile_cards decrypts for
            * accepted friends alone. Before sql/060 the server still sends the old readable column,
            * marked by a "phone" key in profile_visibility; that one is never drawn, so this screen
            * only ever shows a number its owner shared under the new rules. */}
          {profile.phone && !("phone" in (profile.profile_visibility ?? {})) && (
            <p className="profile-view-field">
              <Icon name="phone" inline /> Phone: {profile.phone}
            </p>
          )}

          {(["about", "work", "education", "interests"] as const).map((section) => {
            const fields = PROFILE_FIELD_CONFIGS.filter(
              (f) => f.section === section && profile[f.key] && profile.profile_visibility[f.key]
            );
            if (fields.length === 0) return null;
            return (
              <div key={section} className="profile-view-section">
                <h4 className="profile-view-section-heading">{PROFILE_SECTION_LABELS[section]}</h4>
                {fields.map((f) => (
                  <p key={f.key} className="profile-view-field">
                    <Icon name={f.icon} inline /> {f.label}: {profile[f.key]}
                  </p>
                ))}
              </div>
            );
          })}

          {links.length > 0 && (
            <div className="profile-view-section">
              <h4 className="profile-view-section-heading">Social Links</h4>
              <ProfileLinksList links={links} />
            </div>
          )}

          <div className="friend-profile-actions">
            {SOCIAL_CONNECTIONS_ENABLED && relation.kind === "friend" && (
              <button type="button" className="friend-profile-message-button" onClick={onMessage}>
                <Icon name="messages" inline /> Message
              </button>
            )}
            {SOCIAL_CONNECTIONS_ENABLED && viewerId && relation.kind === "none" && (
              <button type="button" className="friend-profile-message-button" disabled={relationBusy} onClick={handleAddFriend}>
                <Icon name="players" inline /> Add friend
              </button>
            )}
            {SOCIAL_CONNECTIONS_ENABLED && relation.kind === "incoming" && (
              <>
                <button type="button" className="friend-profile-message-button" disabled={relationBusy} onClick={() => handleAnswer("accepted")}>
                  Accept friend request
                </button>
                <button type="button" className="friend-profile-secondary-button" disabled={relationBusy} onClick={() => handleAnswer("declined")}>
                  Decline
                </button>
              </>
            )}
            {SOCIAL_CONNECTIONS_ENABLED && relation.kind === "outgoing" && (
              <button
                type="button"
                className="friend-profile-secondary-button"
                disabled={relationBusy}
                onClick={() => handleDeleteRelation("Friend request cancelled.")}
              >
                Cancel friend request
              </button>
            )}
            {/* Profile-level report and block, next to Message rather than buried in the feed
              * below: this is the screen a reader is on when they decide they want nothing more to
              * do with an account, and "report the person" is a different act from "report one of
              * their posts".
              *
              * onBlocked leaves the screen, and it has to. sql/028's restrictive policy on
              * `profiles` hides this row from the caller the moment the block lands, so staying
              * here would re-render a profile page whose next fetch returns nothing. */}
            {viewerId && (
              <ModerationMenu
                viewerId={viewerId}
                targetKind="profile"
                targetId={friendId}
                authorId={friendId}
                authorName={displayFor(profile)}
                excerpt={[profile.bio, profile.favorite_verse, profile.church].filter(Boolean).join(" · ") || null}
                context="Profile page"
                onBlocked={onBack}
                className="mod-menu-profile"
              />
            )}
          </div>

          {relation.kind === "outgoing" && !relationStatus && (
            <p className="comment-status friend-profile-relation-status">Friend request sent — waiting for {displayFor(profile)} to accept.</p>
          )}
          {relationStatus && <p className="comment-status friend-profile-relation-status">{relationStatus}</p>}

          {isFriend ? (
            <>
              <div className="friend-profile-section">
                <h4>Reading Progress</h4>
                <ReadingProgressGrid userId={friendId} displayName={displayFor(profile)} />
              </div>

              {postsFeature.visible && (
                <div className="friend-profile-section">
                  <h4>
                    Posts
                    <TestingMarker show={postsFeature.inTesting} />
                  </h4>
                  <PostsFeed userId={friendId} viewerId={viewerId} />
                </div>
              )}

              {SOCIAL_CONNECTIONS_ENABLED && relation.kind === "friend" && (
                <div className="group-danger-zone friend-profile-remove">
                  {confirmingRemove ? (
                    <>
                      <p className="comment-status">
                        Remove {displayFor(profile)} from your friends? You'll each stop seeing the other's posts and
                        reading progress, and you won't be able to message each other. They aren't told. You can send
                        a new request later.
                      </p>
                      <button
                        type="button"
                        className="church-action-btn church-action-btn--danger is-confirming"
                        disabled={relationBusy}
                        onClick={() => handleDeleteRelation(`${displayFor(profile)} is no longer your friend.`)}
                      >
                        Yes, remove friend
                      </button>
                      <button type="button" className="church-action-btn" onClick={() => setConfirmingRemove(false)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" className="church-action-btn church-action-btn--danger" onClick={() => setConfirmingRemove(true)}>
                      Remove friend
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="comment-status friend-profile-private-note">
              {displayFor(profile)}'s reading progress and posts are shared with their friends only.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
