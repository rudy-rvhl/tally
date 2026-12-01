import { describe, expect, it } from "vitest";
import { parseWebsiteRequest } from "@/lib/engine/intake";

// Exactly what the website's maintenanceEmail() writes (emerald-website/lib/forms.mjs).
const subject = "[Maintenance – Emergency] 12 rue Principale – Unit 01 – Plumbing";
const text = [
  "Reference: EB-261201-ABCD", "Urgency: Emergency", "Category: Plumbing", "Building: 12 rue Principale", "Unit: 01",
  "Tenant: Marie Tremblay", "Email: marie@example.com", "Phone: 514-555-0101", "Permission to enter: Yes — may enter if absent",
  "Access times: Weekdays after 5 pm", "Photos: 1 attached", "Language: Français",
  "Description: Water is leaking under the kitchen sink. It started this morning.", "The cabinet floor is wet.",
].join("\n");

describe("website maintenance requests", () => {
  it("reads every field of the request email", () => {
    const r = parseWebsiteRequest(subject, text)!;
    expect(r).toMatchObject({
      ref: "EB-261201-ABCD", building: "12 rue Principale", unit: "01", name: "Marie Tremblay", email: "marie@example.com", phone: "514-555-0101",
      permissionToEnter: true, accessTimes: "Weekdays after 5 pm", language: "fr", priority: "URGENT", woCategory: "PLUMBING",
      title: "Plumbing: Water is leaking under the kitchen sink",
    });
    expect(r.description).toBe("Water is leaking under the kitchen sink. It started this morning.\nThe cabinet floor is wet.");
  });
  it("urgency and category map to work order priority and type", () => {
    const r = parseWebsiteRequest("[Maintenance – Routine] 5615 Emerald – Unit 3 – Doors & locks", text.replace("Urgency: Emergency", "Urgency: Routine").replace("Category: Plumbing", "Category: Doors & locks"))!;
    expect([r.priority, r.woCategory]).toEqual(["NORMAL", "OTHER"]);
    expect(parseWebsiteRequest(subject, text.replace("Urgency: Emergency", "Urgency: Urgent"))!.priority).toBe("HIGH");
  });
  it("ignores emails that aren't website requests", () => {
    expect(parseWebsiteRequest("Re: question", "Hello")).toBeNull();
  });
});
