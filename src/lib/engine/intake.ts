/**
 * Maintenance requests from the website (The Emerald Buildings form), as they arrive in the inbox:
 *
 *   Subject: [Maintenance – Urgent] 5615 Emerald – Unit 402 – Plumbing
 *   Reference: EB-261127-ABCD
 *   Urgency: Urgent
 *   Category: Plumbing
 *   Building: 5615 Emerald
 *   Unit: 402
 *   Tenant: …   Email: …   Phone: …
 *   Permission to enter: Yes — may enter if absent
 *   Access times: …   Photos: 2 attached   Language: Français
 *   Description: … (may run over several lines)
 *
 * Pure: turns that into the fields of a work order.
 */
import type { WoPriority } from "./ops";

export interface WebsiteRequest {
  ref: string; urgency: string; category: string; building: string; unit: string; name: string; email: string; phone: string;
  permissionToEnter: boolean | null; accessTimes: string; language: "fr" | "en"; description: string;
  priority: WoPriority; woCategory: string; title: string;
}

const CATEGORY: Record<string, string> = {
  plumbing: "PLUMBING", plomberie: "PLUMBING", electrical: "ELECTRICAL", "électricité": "ELECTRICAL", electricite: "ELECTRICAL",
  "heating / ac": "HEATING", "chauffage / climatisation": "HEATING", appliances: "APPLIANCE", "électroménagers": "APPLIANCE",
  "doors & locks": "OTHER", "portes & serrures": "OTHER", pests: "PEST", parasites: "PEST", "common areas": "CLEANING", "aires communes": "CLEANING", other: "OTHER", autre: "OTHER",
};
const PRIORITY: Record<string, WoPriority> = { emergency: "URGENT", urgence: "URGENT", urgent: "HIGH", routine: "NORMAL", courant: "NORMAL" };

export function parseWebsiteRequest(subject: string, text: string): WebsiteRequest | null {
  const field = new Map<string, string>();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z][A-Za-z ]{1,30}):\s?(.*)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    if (key === "description") { field.set(key, [m[2], ...lines.slice(i + 1)].join("\n").trim()); break; }
    field.set(key, m[2].trim());
  }
  const sub = subject.match(/^\[Maintenance\s*[–-]\s*([^\]]+)\]\s*(.+?)\s*[–-]\s*Unit\s+(.+?)\s*[–-]\s*(.+)$/i);
  const val = (k: string) => { const v = field.get(k) ?? ""; return v === "—" ? "" : v; };
  const ref = val("reference");
  if (!ref || !/^EB-/.test(ref)) return null;
  const urgency = val("urgency") || sub?.[1] || "";
  const category = val("category") || sub?.[4] || "";
  const building = val("building") || sub?.[2] || "";
  const unit = val("unit") || sub?.[3] || "";
  const perm = val("permission to enter").toLowerCase();
  const priority = PRIORITY[urgency.toLowerCase()] ?? "NORMAL";
  const woCategory = CATEGORY[category.toLowerCase()] ?? "OTHER";
  const description = val("description");
  const first = description.split(/[.!?\n]/)[0].trim();
  return {
    ref, urgency, category, building, unit, name: val("tenant"), email: val("email"), phone: val("phone"),
    permissionToEnter: perm.startsWith("yes") ? true : perm.startsWith("no") ? false : null,
    accessTimes: val("access times"), language: /fran/i.test(val("language")) ? "fr" : "en", description,
    priority, woCategory,
    title: `${category || "Maintenance"}: ${first.length > 70 ? `${first.slice(0, 67)}…` : first || "request from the website"}`,
  };
}
