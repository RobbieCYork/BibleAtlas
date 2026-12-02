import { supabase, type FriendRequest } from "./supabase";

/** One account's standing with another, read from `friend_requests` (RLS lets each party see the
 * rows they are in). "none" also covers a declined request: the unique index only covers pending
 * and accepted rows, so a new request can be sent after a decline. */
export type Relation =
  | { kind: "self" }
  | { kind: "none" }
  | { kind: "friend"; requestId: string }
  | { kind: "outgoing"; requestId: string }
  | { kind: "incoming"; requestId: string };

export async function relationWith(me: string, other: string): Promise<Relation | null> {
  if (me === other) return { kind: "self" };
  const { data, error } = await supabase
    .from("friend_requests")
    .select("*")
    .or(`and(sender_id.eq.${me},receiver_id.eq.${other}),and(sender_id.eq.${other},receiver_id.eq.${me})`);
  if (error) return null;
  // Filtered again here: the pair is all that matters and the query language above is easy to get
  // subtly wrong.
  const rows = ((data as FriendRequest[] | null) ?? []).filter(
    (r) => (r.sender_id === me && r.receiver_id === other) || (r.sender_id === other && r.receiver_id === me)
  );
  const accepted = rows.find((r) => r.status === "accepted");
  if (accepted) return { kind: "friend", requestId: accepted.id };
  const pending = rows.find((r) => r.status === "pending");
  if (pending) return pending.sender_id === me ? { kind: "outgoing", requestId: pending.id } : { kind: "incoming", requestId: pending.id };
  return { kind: "none" };
}

/** What a failed friend-request insert actually means. Every failure used to read "You already have
 * a pending or accepted connection", including a block, an RLS refusal and a dropped connection. */
export function friendRequestErrorMessage(error: { code?: string | null } | null): string {
  switch (error?.code) {
    case "23505":
      return "You already have a friend request or friendship with this person.";
    case "23503":
      return "That account no longer exists.";
    case "42501":
      return "You can't send a friend request to this person.";
    default:
      return "Couldn't send the friend request — check your connection and try again.";
  }
}

export async function sendFriendRequest(me: string, other: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await supabase.from("friend_requests").insert({ sender_id: me, receiver_id: other, status: "pending" });
  return error ? { ok: false, message: friendRequestErrorMessage(error) } : { ok: true };
}

/** Name and photo of someone picked from a people search, kept for the profile page that opens next.
 *
 * get_profile_cards (sql/042) returns NO row for someone you have no request with, so without this the
 * profile of a stranger found by search would have no name to show. The search itself already
 * returned name and photo (find_users_by_display_name / find_people_by_contact), so this repeats only
 * what the viewer has just been shown. In memory only. */
const searchCards = new Map<string, { display_name: string | null; avatar_url: string | null }>();

export function rememberSearchCard(person: { id: string; display_name: string | null; avatar_url: string | null }) {
  searchCards.set(person.id, { display_name: person.display_name, avatar_url: person.avatar_url });
}

export function searchCardFor(id: string) {
  return searchCards.get(id) ?? null;
}
