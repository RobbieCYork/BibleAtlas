import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, displayFor, fetchProfileCards } from "../lib/supabase";
import { SOCIAL_CONNECTIONS_ENABLED } from "../lib/features";
import Icon from "./Icon";
import { useHeaderBottom } from "../lib/useHeaderBottom";

const PENDING_KEY = "pending-invite-from";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Applies a friend's invite link once a real (non-guest) session exists, and says what happened.
 *
 * The link is "?invite=<inviter's user id>" (App.tsx saves it to localStorage so it survives sign-up
 * and the email-confirmation redirect). This used to insert a request FROM the inviter TO the new
 * account. RLS (friend_requests_insert_own: auth.uid() = sender_id) refuses that, the error was
 * ignored, and the invite was thrown away: no invite link ever connected anyone.
 *
 * It now sends the request FROM the new account TO the inviter, which RLS allows, and the inviter
 * accepts it like any other. That is deliberate, not a stopgap: a user id is not a secret (it is in
 * every invite link, and lookups return it), so anything that let the holder of an id create a
 * friendship, or a request "from" that id, would let anyone make themselves someone's friend. The
 * inviter's Accept is the consent. Group invite links work the same way for the same reason.
 *
 * One case connects straight away: the inviter had already sent this account a request. Accepting a
 * request someone sent you is the ordinary Accept. */
export default function FriendInviteNotice({ session }: { session: Session | null }) {
  const [notice, setNotice] = useState<string | null>(null);
  const headerBottom = useHeaderBottom(notice !== null);

  useEffect(() => {
    if (!SOCIAL_CONNECTIONS_ENABLED) return;
    if (!session || session.user.is_anonymous) return;
    const me = session.user.id;
    let inviterId: string | null = null;
    try {
      inviterId = localStorage.getItem(PENDING_KEY);
    } catch {
      return;
    }
    if (!inviterId) return;
    const drop = () => {
      try {
        localStorage.removeItem(PENDING_KEY);
      } catch {
        // Nothing to do: the next attempt just tries again.
      }
    };
    if (inviterId === me || !UUID.test(inviterId)) {
      drop();
      return;
    }
    const inviter = inviterId;
    let cancelled = false;

    const nameOf = async () => {
      const [card] = await fetchProfileCards([inviter]);
      return card ? displayFor(card) : "the person who invited you";
    };

    void (async () => {
      const { error } = await supabase
        .from("friend_requests")
        .insert({ sender_id: me, receiver_id: inviter, status: "pending" });

      if (!error) {
        drop();
        const name = await nameOf();
        if (!cancelled) setNotice(`We sent ${name} a friend request from you. You'll be friends once they accept.`);
        return;
      }

      // No code at all is a network failure, not an answer: keep the invite for the next session.
      if (!error.code) return;
      drop();
      if (cancelled) return;

      if (error.code === "23505") {
        // A pending or accepted row already exists between the two accounts, in one direction or the
        // other. If the inviter had asked first, this is their request: accept it.
        const { data } = await supabase
          .from("friend_requests")
          .select("id, sender_id, receiver_id, status")
          .or(`and(sender_id.eq.${me},receiver_id.eq.${inviter}),and(sender_id.eq.${inviter},receiver_id.eq.${me})`);
        const rows = ((data as { id: string; sender_id: string; receiver_id: string; status: string }[] | null) ?? []).filter(
          (r) => (r.sender_id === me && r.receiver_id === inviter) || (r.sender_id === inviter && r.receiver_id === me)
        );
        const name = await nameOf();
        if (cancelled) return;
        if (rows.some((r) => r.status === "accepted")) {
          setNotice(`You and ${name} are already friends.`);
          return;
        }
        const theirs = rows.find((r) => r.status === "pending" && r.sender_id === inviter);
        if (theirs) {
          const { error: answerErr } = await supabase
            .from("friend_requests")
            .update({ status: "accepted", responded_at: new Date().toISOString() })
            .eq("id", theirs.id);
          if (!cancelled) {
            setNotice(
              answerErr
                ? `${name} has sent you a friend request. Open Friends to accept it.`
                : `You and ${name} are now friends.`
            );
          }
          return;
        }
        setNotice(`Your friend request to ${name} is waiting for them to accept.`);
        return;
      }

      // 23503: the inviter's account is gone. 42501: refused (a block, or not a full account).
      setNotice(
        error.code === "23503"
          ? "That invite link no longer works — the account that sent it has been closed."
          : "We couldn't send a friend request from that invite link. You can still find people in Friends."
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [session]);

  if (!notice) return null;
  return (
    <div
      className="friend-request-banner friend-invite-notice"
      role="status"
      aria-live="polite"
      style={headerBottom ? ({ "--fr-banner-top": `${headerBottom}px` } as React.CSSProperties) : undefined}
    >
      <span className="friend-request-banner-who friend-invite-notice-text">
        <span className="auth-avatar" aria-hidden="true">
          <Icon name="players" />
        </span>
        <span className="friend-request-banner-text">{notice}</span>
      </span>
      <div className="friend-request-banner-actions">
        <button type="button" className="friend-request-banner-close" onClick={() => setNotice(null)} aria-label="Close" title="Close">
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
