import { useEffect, useState } from "react";
import Icon from "./Icon";
import VisibilityChip from "./VisibilityChip";
import {
  clearMyPhone,
  fetchMyPhoneStatus,
  legacyClearPhone,
  legacyHasPhone,
  saveMyPhone,
  setMyPhoneLevelOnlyMe,
  type PhoneLevel,
  type PhoneStatus,
} from "../lib/profilePrivacy";

export const PHONE_ONLY_ME_TEXT =
  "Never shown to anyone, not even our team. Stored scrambled and used only so friends can find you.";
export const PHONE_FRIENDS_TEXT = "Shown only to your friends.";

function DeleteConfirm({ busy, onCancel, onConfirm }: { busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="phone-setting-confirm" role="alertdialog" aria-label="Delete phone number">
      <p className="phone-setting-note">Delete your phone number? Friends won't be able to find you by phone.</p>
      <p className="phone-setting-actions">
        <button type="button" className="phone-setting-btn phone-setting-btn-danger" disabled={busy} onClick={onConfirm}>
          {busy ? "…" : "Delete"}
        </button>
        <button type="button" className="phone-setting-btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </p>
    </div>
  );
}

/** "Find me by my cell number" — optional, opt-in, and never shown back.
 *
 * With sql/060 applied the number is sent once to set_my_phone(), hashed on the server with a key
 * the app cannot read, and only "Phone added ✓" comes back. Choosing Friends keeps an encrypted
 * copy that only accepted friends can read; switching back to Only me deletes it straight away.
 *
 * Before sql/060 the old readable column is still there, so this shows only whether a number is
 * present (asked for without fetching it) and offers Remove. Adding a number is not offered until
 * the server can store it scrambled — this screen never makes a promise the server cannot keep. */
export default function PhoneLookupSetting({ userId }: { userId: string }) {
  const [status, setStatus] = useState<PhoneStatus | null | undefined>(undefined);
  const [legacyHas, setLegacyHas] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [formLevel, setFormLevel] = useState<PhoneLevel>("only_me");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchMyPhoneStatus().then(async (s) => {
      if (cancelled) return;
      setStatus(s);
      if (s === null) {
        const has = await legacyHasPhone(userId);
        if (!cancelled) setLegacyHas(has);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (status === undefined) return null;

  // ---- before sql/060
  if (status === null) {
    if (!legacyHas) return null;
    return (
      <div className="phone-setting">
        <p className="phone-setting-row">
          <Icon name="phone" inline /> Phone number added <Icon name="check" inline />
        </p>
        <p className="phone-setting-note">Used only so friends can find you.</p>
        {confirmDelete ? (
          <DeleteConfirm
            busy={busy}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => {
              setBusy(true);
              const ok = await legacyClearPhone(userId);
              setBusy(false);
              setConfirmDelete(false);
              if (ok) setLegacyHas(false);
              else setMessage("Couldn't delete it. Try again.");
            }}
          />
        ) : (
          <p className="phone-setting-actions">
            <button type="button" className="phone-setting-btn phone-setting-btn-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Delete phone number
            </button>
          </p>
        )}
        {message && <p className="phone-setting-note">{message}</p>}
      </div>
    );
  }

  const openForm = (level: PhoneLevel) => {
    setFormLevel(level);
    setValue("");
    setMessage(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setMessage(null);
    const result = await saveMyPhone(value, formLevel);
    // The number leaves the page here, whatever happened.
    setValue("");
    setBusy(false);
    if (result === "ok") {
      setStatus({ hasPhone: true, level: formLevel });
      setFormOpen(false);
      return;
    }
    setMessage(
      result === "invalid"
        ? "That doesn't look like a phone number. Include the area code."
        : result === "taken"
          ? "That number is already on another account."
          : result === "rate_limited"
            ? "Too many changes today. Try again tomorrow."
            : "Couldn't save it — try again."
    );
  };

  const handleLevel = async (next: PhoneLevel) => {
    if (next === "friends") {
      // Only a scrambled copy is kept, so showing it to friends needs the number once more.
      openForm("friends");
      return;
    }
    const before = status;
    setStatus({ hasPhone: true, level: "only_me" });
    const ok = await setMyPhoneLevelOnlyMe();
    if (!ok) {
      setStatus(before);
      setMessage("Couldn't change that — try again.");
    }
  };

  const handleRemove = async () => {
    setConfirmDelete(false);
    const before = status;
    setStatus({ hasPhone: false, level: "only_me" });
    setFormOpen(false);
    const ok = await clearMyPhone();
    if (!ok) {
      setStatus(before);
      setMessage("Couldn't delete it. Try again.");
    }
  };

  return (
    <div className="phone-setting">
      {status.hasPhone && !formOpen && (
        <>
          <p className="phone-setting-row">
            <Icon name="phone" inline /> Phone number added <Icon name="check" inline />
            <VisibilityChip
              level={status.level}
              options={["friends", "only_me"]}
              fieldLabel="Phone"
              onChange={(l) => handleLevel(l as PhoneLevel)}
            />
          </p>
          <p className="phone-setting-note">{status.level === "friends" ? PHONE_FRIENDS_TEXT : PHONE_ONLY_ME_TEXT}</p>
          {confirmDelete ? (
            <DeleteConfirm busy={false} onCancel={() => setConfirmDelete(false)} onConfirm={handleRemove} />
          ) : (
            <p className="phone-setting-actions">
              <button type="button" className="phone-setting-btn" onClick={() => openForm(status.level)}>
                Change phone number
              </button>
              <button type="button" className="phone-setting-btn phone-setting-btn-danger" onClick={() => setConfirmDelete(true)}>
                Delete phone number
              </button>
            </p>
          )}
        </>
      )}

      {!status.hasPhone && !formOpen && (
        <button type="button" className="phone-setting-add" onClick={() => openForm("only_me")}>
          <Icon name="phone" inline /> Add a phone number so friends can find me (optional)
        </button>
      )}

      {formOpen && (
        <form className="phone-setting-form" onSubmit={handleSave}>
          <div className="profile-edit-field-row">
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={status.hasPhone ? "New phone number" : "Phone number"}
              aria-label="Phone number"
            />
            <VisibilityChip
              level={formLevel}
              options={["friends", "only_me"]}
              fieldLabel="Phone"
              onChange={(l) => setFormLevel(l as PhoneLevel)}
            />
          </div>
          <p className="phone-setting-note">{formLevel === "friends" ? PHONE_FRIENDS_TEXT : PHONE_ONLY_ME_TEXT}</p>
          <p className="phone-setting-actions">
            <button type="submit" disabled={busy || !value.trim()}>
              {busy ? "…" : "Save phone number"}
            </button>
            <button type="button" className="phone-setting-btn" onClick={() => setFormOpen(false)} disabled={busy}>
              Cancel
            </button>
          </p>
        </form>
      )}
      {message && <p className="phone-setting-note phone-setting-error">{message}</p>}
    </div>
  );
}
