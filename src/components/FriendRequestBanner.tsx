import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, displayFor, fetchProfileCards, type Profile } from "../lib/supabase";
import Icon from "./Icon";
import { useHeaderBottom } from "../lib/useHeaderBottom";

interface PendingRequest {
  id: string;
  sender_id: string;
  created_at: string;
}

const storageKey = (userId: string) => `cb:dismissed-friend-requests:${userId}`;

function readDismissed(userId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(userId: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify([...ids].slice(-200)));
  } catch {
    // Private mode or blocked storage: the banner simply comes back next time.
  }
}

/** In-app banner for an incoming friend request, on whatever screen the reader is on — when the
 * request arrives while the app is open, and on the next open for any request still pending.
 *
 * Accept and Decline answer it right here. X only hides this banner: the request stays pending and is
 * still under Requests in Friends. Dismissals are remembered per account in this browser, so a
 * request the reader has waved away does not keep coming back. */
export default function FriendRequestBanner({
  session,
  onOpenFriends,
}: {
  session: Session | null;
  onOpenFriends: (view: "friends") => void;
}) {
  const userId = session && !session.user.is_anonymous ? session.user.id : null;
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [senders, setSenders] = useState<Record<string, Profile>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const headerBottom = useHeaderBottom(pending.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase
      .from("friend_requests")
      .select("id, sender_id, created_at")
      .eq("receiver_id", userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    const rows = (data as PendingRequest[] | null) ?? [];
    setPending(rows);
    const ids = rows.map((r) => r.sender_id);
    if (ids.length > 0) {
      const cards = await fetchProfileCards(ids);
      const map: Record<string, Profile> = {};
      cards.forEach((c) => (map[c.id] = c));
      setSenders(map);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setPending([]);
      return;
    }
    setDismissed(readDismissed(userId));
    load();
    const channel = supabase
      .channel(`friend-request-banner-${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friend_requests", filter: `receiver_id=eq.${userId}` },
        () => load()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, load]);

  if (!userId) return null;
  const current = pending.find((r) => !dismissed.has(r.id));
  if (!current) return null;
  const sender = senders[current.sender_id];
  const name = sender ? displayFor(sender) : "Someone";

  const respond = async (status: "accepted" | "declined") => {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase
      .from("friend_requests")
      .update({ status, responded_at: new Date().toISOString() })
      .eq("id", current.id);
    setBusy(false);
    if (err) {
      setError("Couldn't answer that — try again, or use Friends.");
      return;
    }
    setPending((prev) => prev.filter((r) => r.id !== current.id));
  };

  const dismiss = () => {
    const next = new Set(dismissed);
    next.add(current.id);
    setDismissed(next);
    writeDismissed(userId, next);
  };

  return (
    <div
      className="friend-request-banner"
      role="status"
      aria-live="polite"
      style={headerBottom ? ({ "--fr-banner-top": `${headerBottom}px` } as React.CSSProperties) : undefined}
    >
      <button type="button" className="friend-request-banner-who" onClick={() => onOpenFriends("friends")}>
        <span className="auth-avatar" aria-hidden="true">
          {sender?.avatar_url ? <img src={sender.avatar_url} alt="" /> : <Icon name="players" />}
        </span>
        <span className="friend-request-banner-text">
          <strong>{name}</strong> sent you a friend request
        </span>
      </button>
      <div className="friend-request-banner-actions">
        <button type="button" className="friend-request-banner-accept" disabled={busy} onClick={() => respond("accepted")}>
          Accept
        </button>
        <button type="button" className="friend-request-banner-deny" disabled={busy} onClick={() => respond("declined")}>
          Decline
        </button>
        <button
          type="button"
          className="friend-request-banner-close"
          onClick={dismiss}
          aria-label="Hide this for now. The request stays in Friends."
          title="Hide for now"
        >
          <Icon name="close" />
        </button>
      </div>
      {error && <p className="friend-request-banner-error">{error}</p>}
    </div>
  );
}
