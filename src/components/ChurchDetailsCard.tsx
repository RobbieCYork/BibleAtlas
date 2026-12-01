import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { normalizeChurchWebsite } from "../lib/churchWebsite";
import { SIGNUP_CHURCH_MAX } from "../lib/signupChurch";
import "./ChurchDetailsCard.css";

export const CHURCH_CARD_SEEN_KEY = "church_card_seen_at";
export const churchCardSeenStorageKey = (userId: string) => `church-card-seen:${userId}`;

const readLocal = (userId: string) => {
  try {
    return localStorage.getItem(churchCardSeenStorageKey(userId));
  } catch {
    return null;
  }
};

/**
 * "Tell us about your church": one short, skippable card, shown once, to a new account that gave a
 * church name, after the welcome tour has been shown and closed. Three optional fields. They go to
 * columns the profile already has: church_website (normalised to a bare domain, follows the
 * church visibility) and location as "City, State" (Only me by default). An existing value is
 * never overwritten. No migration.
 */
export default function ChurchDetailsCard({
  userId,
  metadataSeen,
  askChurch = false,
}: {
  userId: string;
  metadataSeen: unknown;
  /** A Google sign-up skips the form that asks for a church name, so for them the card asks for it too. */
  askChurch?: boolean;
}) {
  const [show, setShow] = useState(false);
  const [churchName, setChurchName] = useState("");
  const [hasChurch, setHasChurch] = useState(true);
  const [website, setWebsite] = useState("");
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("");
  const [hasLocation, setHasLocation] = useState(false);
  const [hasWebsite, setHasWebsite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (metadataSeen || readLocal(userId)) return;
    let alive = true;
    supabase
      .from("profiles")
      .select("church, church_website, location")
      .eq("id", userId)
      .single()
      .then(({ data }) => {
        const row = data as { church: string | null; church_website: string | null; location: string | null } | null;
        if (!alive || !row) return;
        const hasC = !!row.church?.trim();
        if (!hasC && !askChurch) return;
        const w = !!row.church_website?.trim();
        const l = !!row.location?.trim();
        if (w && l && hasC) return;
        setHasChurch(hasC);
        setHasWebsite(w);
        setHasLocation(l);
        setShow(true);
        // Once means once: marked the moment it opens, here and on the account.
        const at = new Date().toISOString();
        try {
          localStorage.setItem(churchCardSeenStorageKey(userId), at);
        } catch {
          /* the account mark still applies */
        }
        void supabase.auth.updateUser({ data: { [CHURCH_CARD_SEEN_KEY]: at } }).catch(() => {});
      });
    return () => {
      alive = false;
    };
  }, [userId, metadataSeen, askChurch]);

  if (!show) return null;

  const save = async () => {
    const update: Record<string, string> = {};
    if (!hasChurch && churchName.trim()) update.church = churchName.trim().slice(0, SIGNUP_CHURCH_MAX);
    if (!hasWebsite && website.trim()) {
      const domain = normalizeChurchWebsite(website);
      if (!domain) {
        setError("That doesn't look like a web address — try something like gracechurch.org.");
        return;
      }
      update.church_website = domain;
    }
    const place = [city.trim(), region.trim()].filter(Boolean).join(", ");
    if (!hasLocation && place) update.location = place.slice(0, 120);
    if (Object.keys(update).length === 0) {
      setShow(false);
      return;
    }
    setSaving(true);
    const { error: err } = await supabase.from("profiles").update(update).eq("id", userId);
    setSaving(false);
    if (err) {
      setError("Couldn't save — you can add these later in My Profile.");
      return;
    }
    setShow(false);
  };

  return (
    <div className="church-card-shade" role="dialog" aria-modal="true" aria-labelledby="church-card-title">
      <div className="church-card">
        <h2 id="church-card-title">Tell us about your church</h2>
        <p className="church-card-sub">All optional. You can add or change these later in My Profile.</p>
        {!hasChurch && (
          <label>
            Church you attend
            <input
              type="text"
              autoComplete="off"
              maxLength={SIGNUP_CHURCH_MAX}
              value={churchName}
              onChange={(e) => setChurchName(e.target.value)}
            />
          </label>
        )}
        {!hasWebsite && (
          <label>
            Church website
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder="gracechurch.org"
              maxLength={200}
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        )}
        {!hasLocation && (
          <div className="church-card-row">
            <label>
              City
              <input type="text" autoComplete="address-level2" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} />
            </label>
            <label>
              State / region
              <input type="text" autoComplete="address-level1" maxLength={40} value={region} onChange={(e) => setRegion(e.target.value)} />
            </label>
          </div>
        )}
        {!hasLocation && <p className="church-card-note">Your city and state are visible only to you unless you change that in My Profile.</p>}
        {error && <p className="church-card-error" role="alert">{error}</p>}
        <div className="church-card-actions">
          <button type="button" className="church-card-skip" onClick={() => setShow(false)} disabled={saving}>
            Skip
          </button>
          <button type="button" className="church-card-save" onClick={save} disabled={saving}>
            {saving ? "…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
