import { describe, expect, it } from "vitest";
import { daysOpen, dueBucket, sortWorkOrders, woLabel } from "@/lib/engine/ops";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("operations", () => {
  it("bills by due date: overdue, today, this week, later", () => {
    expect(["2026-11-29", "2026-11-30", "2026-12-07", "2026-12-08", null].map((x) => dueBucket(x, "2026-11-30"))).toEqual(["OVERDUE", "TODAY", "THIS_WEEK", "LATER", "NO_DATE"]);
  });
  it("work orders: open first, urgent first, oldest first", () => {
    const list = [
      { number: 1, status: "DONE", priority: "URGENT", reportedAt: d("2026-11-01") },
      { number: 2, status: "NEW", priority: "LOW", reportedAt: d("2026-11-02") },
      { number: 3, status: "SCHEDULED", priority: "URGENT", reportedAt: d("2026-11-20") },
      { number: 4, status: "NEW", priority: "URGENT", reportedAt: d("2026-11-10") },
    ];
    expect(sortWorkOrders(list).map((w) => w.number)).toEqual([4, 3, 2, 1]);
  });
  it("days open and labels", () => {
    expect(daysOpen(d("2026-11-20"), null, d("2026-11-30"))).toBe(10);
    expect(daysOpen(d("2026-11-20"), d("2026-11-22"), d("2026-11-30"))).toBe(2);
    expect(woLabel(12)).toBe("WO-12");
  });
});
