import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { isMissingSchema } from "./churchApi";

/**
 * The church directory (sql/067): search, one church's public page, and the opt-in
 * "Capstone members who attend" list.
 *
 * Who can see what is decided in sql/067, not here:
 *  - church_directory_search / church_directory_profile: anyone, guests included. Public listings
 *    only (the seeded directory), plus, for a full account, the user-registered churches 065's
 *    search already showed. Never a church id to a non-member, never anything about a person.
 *  - church_directory_members: full accounts only; only members who turned on
 *    "Show me in my church's member list" (church_member_listing, OFF by default).
 *
 * Joining reuses ask_to_join_church (065): a public listing with open_join joins on the spot,
 * anything else becomes a request its admin approves.
 *
 * Before sql/067 is applied every rpc answers PGRST202, useChurchDirectoryAvailable() settles on
 * false, and the callers draw what they drew before.
 */

export const CHURCH_DIRECTORY_MIN = 2;
export const CHURCH_LISTING_LABEL = "Show me in my church's member list";
export const CHURCH_LISTING_NOTE =
  "Off unless you turn it on. When it is on, signed-in Capstone Bible members who open your church's page see your name and photo there. Nothing else, and never your email.";
export const CLAIM_EMAIL = "admin@capstonebible.com";

export type DirectoryStatus = "member" | "pending" | "none";

export interface DirectoryHit {
  slug: string | null;
  pickKey: string;
  name: string;
  city: string | null;
  region: string | null;
  denomination: string | null;
  logoUrl: string | null;
  listed: boolean;
  myStatus: DirectoryStatus;
}

export interface DirectoryProfile {
  slug: string;
  pickKey: string;
  churchId: string | null;
  name: string;
  denomination: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  website: string | null;
  phone: string | null;
  leadPastor: string | null;
  logoUrl: string | null;
  about: string | null;
  serviceTimes: string | null;
  openJoin: boolean;
  claimed: boolean;
  listedMemberCount: number;
  myStatus: DirectoryStatus;
}

export interface DirectoryMember {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  isMe: boolean;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const status = (v: unknown): DirectoryStatus => (v === "member" || v === "pending" ? v : "none");

let available: boolean | null = null;
let probe: Promise<boolean> | null = null;

export function churchDirectoryAvailable(): Promise<boolean> {
  if (available !== null) return Promise.resolve(available);
  if (!probe) {
    probe = Promise.resolve(supabase.rpc("church_directory_profile", { p_slug: "" }))
      .then(({ error }) => {
        if (!error) return (available = true);
        if (isMissingSchema(error)) return (available = false);
        return false; // a blip: answer false now, ask again next time
      })
      .catch(() => false)
      .finally(() => {
        if (available === null) probe = null;
      });
  }
  return probe;
}

/** `null` while asking. */
export function useChurchDirectoryAvailable(): boolean | null {
  const [value, setValue] = useState<boolean | null>(available);
  useEffect(() => {
    if (value !== null) return;
    let cancelled = false;
    void churchDirectoryAvailable().then((v) => {
      if (!cancelled) setValue(v);
    });
    return () => {
      cancelled = true;
    };
  }, [value]);
  return value;
}

export async function searchChurchDirectory(query: string): Promise<DirectoryHit[]> {
  const q = query.trim();
  if (q.length < CHURCH_DIRECTORY_MIN) return [];
  const { data, error } = await supabase.rpc("church_directory_search", { query: q });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    slug: s(r.slug),
    pickKey: String(r.pick_key),
    name: String(r.name ?? ""),
    city: s(r.city),
    region: s(r.region),
    denomination: s(r.denomination),
    logoUrl: s(r.logo_url),
    listed: r.listed === true,
    myStatus: status(r.my_status),
  }));
}

export async function fetchChurchDirectoryProfile(slug: string): Promise<DirectoryProfile | null> {
  const { data, error } = await supabase.rpc("church_directory_profile", { p_slug: slug });
  if (error) throw new Error(error.message);
  const r = data as Record<string, unknown> | null;
  if (!r) return null;
  return {
    slug: String(r.slug),
    pickKey: String(r.pick_key),
    churchId: s(r.church_id),
    name: String(r.name ?? ""),
    denomination: s(r.denomination),
    addressLine1: s(r.address_line1),
    addressLine2: s(r.address_line2),
    city: s(r.city),
    region: s(r.region),
    postalCode: s(r.postal_code),
    website: s(r.website),
    phone: s(r.phone),
    leadPastor: s(r.lead_pastor),
    logoUrl: s(r.logo_url),
    about: s(r.about),
    serviceTimes: s(r.service_times),
    openJoin: r.open_join === true,
    claimed: r.claimed === true,
    listedMemberCount: typeof r.listed_member_count === "number" ? r.listed_member_count : 0,
    myStatus: status(r.my_status),
  };
}

export async function fetchChurchDirectoryMembers(slug: string): Promise<DirectoryMember[]> {
  const { data, error } = await supabase.rpc("church_directory_members", { p_slug: slug });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    userId: String(r.user_id),
    displayName: String(r.display_name ?? "Someone"),
    avatarUrl: s(r.avatar_url),
    isMe: r.is_me === true,
  }));
}

export async function fetchMyChurchListing(): Promise<boolean> {
  const { data, error } = await supabase.rpc("my_church_member_listing");
  if (error) throw new Error(error.message);
  return data === true;
}

export async function setMyChurchListing(on: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc("set_church_member_listing", { p_on: on });
  if (error) throw new Error(error.message);
  return data === true;
}

/** "Boise, ID" */
export function placeLine(c: { city: string | null; region: string | null }): string {
  return [c.city, c.region].filter(Boolean).join(", ");
}

/** A tel: link for a US-style number, or null when there are not enough digits to dial. */
export function telHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length >= 7 ? `tel:${digits}` : null;
}

export function websiteHref(website: string | null): string | null {
  if (!website) return null;
  const w = /^https?:\/\//i.test(website) ? website : `https://${website}`;
  try {
    const u = new URL(w);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function websiteLabel(website: string | null): string {
  return (website ?? "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}

export function claimMailto(p: { name: string; slug: string }): string {
  const subject = `Claim or correct a church listing: ${p.name} (${p.slug})`;
  return `mailto:${CLAIM_EMAIL}?subject=${encodeURIComponent(subject)}`;
}
