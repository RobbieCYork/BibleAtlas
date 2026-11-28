import { useEffect, useState } from "react";
import { displayFor, fetchProfileCards, formatJoinDate, type Profile } from "../lib/supabase";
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
}

/** A friend's read-only profile page — photo/church/bio/favorite verse, reading progress, and their
 * public notes as posts with comments. Reachable from the Friends list ("View Profile"), separate
 * from jumping straight into Messages. */
export default function FriendProfileView({ friendId, viewerId, onBack, backLabel = "Back to friends list", onMessage, expand, style, hidden }: FriendProfileViewProps) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loaded, setLoaded] = useState(false);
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

  return (
    <div className={`friends-panel ${expand ? "panel-expand" : ""} ${hidden ? "bible-panel-hidden" : ""}`} style={expand ? undefined : style}>
      <SocialHeader title={profile ? displayFor(profile) : "Profile"} onBack={onBack} backLabel={backLabel} />

      {!loaded && <p className="comment-status">Loading…</p>}

      {loaded && profile && (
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
            {SOCIAL_CONNECTIONS_ENABLED && (
              <button type="button" className="friend-profile-message-button" onClick={onMessage}>
                <Icon name="messages" inline /> Message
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
        </div>
      )}
    </div>
  );
}
