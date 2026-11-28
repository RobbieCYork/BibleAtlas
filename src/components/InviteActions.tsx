import { useState } from "react";
import Icon from "./Icon";
import { inviteHrefs, inviteLinkFor, inviteMessageFor, type ContactKind } from "../lib/profilePrivacy";

/** Shown under "No one found": invite the person instead. Every option opens the user's OWN device —
 * the share sheet, their texting app (sms:) or their email app (mailto:) — with the invite link and a
 * short message filled in. The app itself never sends a text or an email, and nothing goes anywhere
 * until the user presses Send there. */
export default function InviteActions({
  userId,
  contact,
  kind,
}: {
  userId: string;
  contact: string;
  kind: ContactKind | null;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const link = inviteLinkFor(userId);
  const message = inviteMessageFor(link);
  const { sms, mailto } = inviteHrefs(contact, kind, message);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleShare = async () => {
    try {
      await navigator.share({ title: "Join me on Capstone Bible", text: message });
    } catch {
      // Closing the share sheet is not an error worth showing.
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("Invite copied — paste it into a text or email.");
    } catch {
      setStatus(message);
    }
  };

  return (
    <div className="invite-actions">
      <p className="invite-actions-title">Not on Capstone Bible yet? Send them an invite.</p>
      <div className="invite-actions-row">
        {canShare && (
          <button type="button" onClick={handleShare}>
            <Icon name="share" inline /> Share
          </button>
        )}
        {kind !== "email" && (
          <a className="invite-actions-link" href={sms}>
            <Icon name="messages" inline /> Text
          </a>
        )}
        {kind !== "phone" && (
          <a className="invite-actions-link" href={mailto}>
            <Icon name="doc" inline /> Email
          </a>
        )}
        {!canShare && (
          <button type="button" onClick={handleCopy}>
            <Icon name="link" inline /> Copy
          </button>
        )}
      </div>
      {status && <p className="comment-status">{status}</p>}
    </div>
  );
}
