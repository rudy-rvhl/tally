// End-to-end workflow test: a first-time user registers, adds accounts, imports
// the four sample statements, and checks that totals, drill-downs, duplicate
// protection, transfer linking and question answering behave correctly.
// Usage: BASE_URL=http://localhost:3100 node e2e/smoke.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SHOTS = path.join(here, "screens");
mkdirSync(SHOTS, { recursive: true });
const sample = (f) => path.join(here, "..", "samples", f);
let failures = 0;
const check = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) failures++; };
/** First money amount in a string, e.g. "Money spent$6,097.95▲ $2..." -> 6097.95 */
const money = (s) => { const m = String(s).match(/-?\$?\s?(-?[\d,]+\.\d{2}|-?\d+)/); return m ? Number(m[1].replace(/,/g, "")) : NaN; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on("response", (r) => { if (r.request().method() === "POST" && process.env.DEBUG) console.log("POST", r.url(), r.status()); });
page.on("console", (m) => { if (process.env.DEBUG) console.log("console:", m.type(), m.text()); });
page.on("pageerror", (e) => { console.log("PAGE ERROR", page.url(), e.message); failures++; });
// Wait for hydration before interacting, like a real user would.
const go = async (url) => { await page.goto(url); await page.waitForLoadState("networkidle"); };
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

// 1. Register
const email = `owner+${Date.now()}@example.com`;
await go(`${BASE}/register`);
await page.fill("#name", "Rosa Martin");
await page.fill("#email", email);
await page.fill("#password", "correct horse battery");
await page.click("button:has-text('Create my account')");
await page.waitForURL(`${BASE}/`);
await page.waitForSelector("text=Start by adding a bank account or card");
check(true, "new user lands on Overview with one clear next step");

// 2. Accounts
async function addAccount(a) {
  await go(`${BASE}/accounts/new`);
  await page.fill("#institution", a.institution);
  await page.fill("#name", a.name);
  await page.selectOption("#type", a.type);
  await page.selectOption("#ownership", a.ownership ?? "BUSINESS");
  if (a.mask) await page.fill("#mask", a.mask);
  await page.click("button:has-text('Add account')");
  await page.waitForURL(/\/accounts\/c/, { timeout: 15000 });
  return page.url().split("/accounts/")[1];
}
const ids = {
  rbc: await addAccount({ institution: "RBC Royal Bank", name: "Operating Account", type: "BUSINESS_CHEQUING", mask: "4567" }),
  amex: await addAccount({ institution: "American Express", name: "Business Amex", type: "BUSINESS_CREDIT_CARD" }),
  scotia: await addAccount({ institution: "Scotiabank", name: "Scotia Visa", type: "CREDIT_CARD", mask: "8812" }),
  td: await addAccount({ institution: "TD Canada Trust", name: "Personal Chequing", type: "PERSONAL_CHEQUING", ownership: "PERSONAL" }),
};
check(Object.values(ids).every(Boolean), "four accounts created");

// 3. Import each statement through the drag-and-drop page
async function importFile(accountId, file, { expectNew, fill } = {}) {
  await go(`${BASE}/import?account=${accountId}`);
  await page.setInputFiles("input[type=file]", sample(file));
  await page.waitForSelector("text=Check what we found", { timeout: 30000 });
  if (fill) await fill();
  const newChip = await page.textContent(".chip:has-text('new')");
  if (expectNew !== undefined) check(money(newChip) === expectNew, `${file}: preview shows ${expectNew} new (got "${newChip}")`);
  return newChip;
}
async function commit() {
  await page.click("button:has-text('Import Transactions')");
  await page.waitForSelector("text=/Imported \\d+ transaction/", { timeout: 60000 });
  return page.textContent("h2");
}

await importFile(ids.rbc, "rbc-business-chequing-2026-08-to-10.csv", { expectNew: 24 });
await shot("01-import-preview");
check(await page.isVisible("text=/recognised this as a RBC Royal Bank statement/"), "RBC layout recognised");
check((await commit()).includes("24"), "RBC: 24 imported");

await importFile(ids.amex, "amex-business-2026-08-to-10.csv", { expectNew: 33 });
check(await page.isVisible("text=lists purchases as positive"), "Amex sign convention explained in plain language");
check((await commit()).includes("33"), "Amex: 33 imported");
await shot("02-import-result");

await importFile(ids.scotia, "scotiabank-visa-2026-09-to-10.ofx", { expectNew: 11, fill: async () => {
  await page.locator("details:has(#p3)").evaluate((d) => { d.open = true; });
  await page.fill("#p3", "3136.55");
} });
check((await commit()).includes("11"), "Scotia OFX: 11 imported");
await importFile(ids.td, "td-personal-chequing-2026-10.csv", { expectNew: 4 });
check((await commit()).includes("4"), "TD: both identical Tim Hortons charges kept (4 imported)");

// 4. Duplicate protection: upload the Amex file again
await importFile(ids.amex, "amex-business-2026-08-to-10.csv", { expectNew: 0 });
check(await page.isVisible("text=You uploaded this exact file"), "re-upload is recognised");
check(await page.isDisabled("button:has-text('Import Transactions')"), "nothing to import on re-upload");

// 5. Overview for October 2026
await go(`${BASE}/?month=2026-10`);
await shot("03-overview");
const spentCard = await page.locator("a:has-text('Money spent')").first().textContent();
// Expected October spending (operating expenses only), computed independently from the sample files:
const oct = {
  rbc: 2400 + (186.40 + 10) + 19.95 + 900, // rent, hydro, fee, e-transfer (purchase)
  amex: 39.99 + 11.50 + 21.60 + 120 + 75 + 250 + 310.45 + 9.99 + 6.45 + (84.30 + 30) + (300 + 300) + 642.18 - 64.99,
  scotia: 112.34 + 61.12 + 149.00 + 31.20 + 18.50,
  td: 4.85 * 2 + 63.27,
};
const expected = Object.values(oct).reduce((a, b) => a + b, 0);
check(Math.abs(money(spentCard) - expected) < 0.005, `October spending = ${expected.toFixed(2)} (excludes card payments, loan payments; nets refunds). Got "${spentCard}"`);
check(await page.isVisible("text=What changed?"), "plain-language summary present");
const firstInsight = await page.locator("text=/You spent .* (more|less) in October than in September/").first().textContent();
check(!!firstInsight, `insight explains change: "${firstInsight}"`);

// 6. Drill down: Overview -> Amazon -> October -> purchase -> account
await go(`${BASE}/spending?view=suppliers`);
await shot("04-spending-suppliers");
await page.click("table a:text-is('Amazon')");
await page.waitForURL(/suppliers\//);
await shot("05-supplier-amazon");
const amazonAll = 75.12 + 42.80 + 120 + 64.99 + 9.99 + 120 + 75 + 250 + 310.45 + 9.99 - 64.99 + 89.99 + 149.00;
const life = await page.locator("a:has-text('Total spent, all time')").textContent();
check(Math.abs(money(life) - amazonAll) < 0.005, `Amazon combined across 2 cards and 5 spellings = ${amazonAll.toFixed(2)} (got "${life}")`);
check(await page.isVisible("text=across 2 accounts"), "Amazon shows accounts used");
await page.click("a:has-text('Oct 2026')").catch(() => {});
const firstRow = page.locator("table tbody tr a").first();
await firstRow.click();
await page.waitForURL(/transactions\/c/);
check(await page.isVisible("text=Wording on the statement"), "transaction detail shows original statement wording");
check(await page.isVisible("text=Came from"), "transaction detail links to the source statement file");
await shot("06-transaction-detail");
await page.goBack();
await page.waitForURL(/suppliers\//);
check(page.url().includes("suppliers/"), "back returns to the supplier view");

// 7. Transfers linked automatically; card payments are not spending
await go(`${BASE}/transactions?kind=CARD_PAYMENT`);
const linkedIcons = await page.locator("[title='Linked to the other side of this transfer']").count();
check(linkedIcons >= 10, `card payments linked across accounts (${linkedIcons} linked rows)`);

// 8. Ask
async function ask(q) {
  await go(`${BASE}/ask?q=${encodeURIComponent(q)}`);
  return page.textContent("h2");
}
const a1 = await ask("How much did we spend on Amazon this year?");
check(Math.abs(money(a1) - amazonAll) < 0.005, `Ask Amazon this year -> "${a1}"`);
await page.click("a:has-text('See the transactions')");
await page.waitForURL(/transactions\?/);
check(await page.isVisible("text=Amazon transactions"), "answer links to its source transactions");
const a2 = await ask("What were my five largest expenses in October 2026?");
check(/5 largest/.test(a2), `top five: "${a2}"`);
const a3 = await ask("Which suppliers increased their prices?");
check(/went up/.test(a3) && (await page.isVisible("text=Adobe")), `price increase found (Adobe): "${a3}"`);
const a4 = await ask("Compare October with September");
check(/October 2026 vs .* September 2026/.test(a4), `compare: "${a4}"`);
const a5 = await ask("Show me all purchases on my Amex in September");
check(/You spent/.test(a5), `amex september: "${a5}"`);
await shot("07-ask");

// 9. Review queue has plain-language items with actions
await go(`${BASE}/review`);
await shot("08-review");
check(await page.isVisible("text=Transactions to review"), "review page loads");

// 10. Reconciliation: Scotia statement balances
await go(`${BASE}/accounts/${ids.scotia}`);
await shot("09-account-scotia");
check(await page.isVisible("text=Matches your statement"), "Scotiabank Visa statement reconciles");

// 11. Reports and accountant mode
await go(`${BASE}/reports?month=2026-10`);
await shot("10-reports");
check(await page.isVisible("text=October 2026 summary"), "monthly report renders");
await go(`${BASE}/accountant?tab=journal&month=2026-10`);
check(await page.isVisible("text=Accountant View is turned off"), "accountant tools are hidden until needed");
await page.click("button:has-text('Turn on Accountant View')");
await page.waitForSelector("text=Trial balance", { timeout: 15000 });
check(await page.isVisible("text=Debits equal credits."), "trial balance balances");
await shot("11-accountant-journal");

// 11b. Correcting mistakes safely
// Review: answer a category question for the e-transfer
await go(`${BASE}/review`);
const before = await page.locator(".card:has-text('TREMBLAY')").count();
await page.locator(".card:has-text('TREMBLAY') select[name=categoryId]").selectOption({ label: "Professional services" });
await page.locator(".card:has-text('TREMBLAY') button:has-text('Save')").click();
await page.locator(".card:has-text('TREMBLAY')").waitFor({ state: "detached", timeout: 15000 });
await go(`${BASE}/review`);
check(before === 1 && (await page.locator(".card:has-text('TREMBLAY')").count()) === 0, "answering a review question removes it from the queue");

// Mark a purchase as a duplicate, check it leaves the totals, then restore it
const spentOf = async () => { await go(`${BASE}/?month=2026-10`); return money(await page.locator("a:has-text('Money spent')").first().textContent()); };
const spentBefore = await spentOf();
await go(`${BASE}/transactions?q=AIR%20CANADA`);
await page.locator("table tbody tr a").first().click();
await page.waitForURL(/transactions\/c/);
const txnUrl = page.url();
await page.click("button:has-text('Mark as duplicate')");
await page.waitForSelector("text=excluded from all totals", { timeout: 15000 });
const spentExcluded = await spentOf();
check(Math.abs(spentBefore - spentExcluded - 642.18) < 0.005, `duplicate leaves totals (${spentBefore} -> ${spentExcluded})`);
await go(txnUrl);
await page.click("button:has-text('Restore it')");
await page.waitForSelector("button:has-text('Mark as duplicate')", { timeout: 15000 });
check(Math.abs((await spentOf()) - spentBefore) < 0.005, "restoring a duplicate puts it back in the totals");
await go(txnUrl);
check(await page.isVisible("text=Marked as a duplicate") && await page.isVisible("text=Restored"), "both changes appear in the change history");

// Attach a receipt
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
await page.setInputFiles("input[name=receipt]", { name: "air-canada-invoice.png", mimeType: "image/png", buffer: png });
await page.click("button:has-text('Attach')");
await page.waitForSelector("text=Receipt attached.", { timeout: 15000 });
await go(txnUrl);
const receiptHref = await page.locator("a:has-text('air-canada-invoice.png')").getAttribute("href");
const rr = await page.request.get(`${BASE}${receiptHref}`);
check(rr.ok() && Buffer.compare(Buffer.from(await rr.body()), png) === 0, "receipt is stored encrypted and comes back byte-for-byte");

// Split a Costco purchase (Accountant View is on)
await go(`${BASE}/transactions?q=COSTCO&month=2026-10`);
await page.locator("table tbody tr a").first().click();
await page.waitForURL(/transactions\/c/);
const cats = page.locator("select[name=splitCategory]");
const amts = page.locator("input[name=splitAmount]");
await cats.nth(0).selectOption({ label: "Groceries" }); await amts.nth(0).fill("80.00");
await cats.nth(1).selectOption({ label: "Office expenses" }); await amts.nth(1).fill("30.00");
await page.click("button:has-text('Save split')");
await page.waitForSelector("text=/The parts add up to 110.00/", { timeout: 15000 });
check(true, "a split that doesn't add up is refused with a clear explanation");
await amts.nth(1).fill("32.34");
await page.click("button:has-text('Save split')");
await page.waitForSelector("text=Split saved.", { timeout: 15000 });
await go(`${BASE}/spending?view=categories&month=2026-10`);
check(await page.locator("section a:has-text('Office expenses')").first().isVisible() && (await page.locator("section a:has-text('Office expenses')").first().textContent()).includes("95.61"), "split parts show up under their own categories (office = $63.27 Staples + $32.34 split)");

// Combine two supplier names
await go(`${BASE}/settings`);
await page.selectOption("#into", { label: await page.locator("#into option:has-text('Uber Eats')").textContent() });
await page.locator("label:has-text('Starbucks') input[name=from]").check();
await page.click("button:has-text('Combine')");
await page.waitForSelector("text=/Combined 1 supplier name/", { timeout: 15000 });
await go(`${BASE}/transactions?q=STARBUCKS`);
check((await page.locator("table tbody tr:has-text('Uber Eats')").count()) === 3, "combined supplier's transactions moved, nothing deleted");

// 11c. PDF statements: a French text PDF and a scanned (image-only) PDF
const pdfSample = (f) => path.join(here, "..", "samples", "pdf", f);
async function importPdf(account, file, expectNew) {
  const id = await addAccount(account);
  await go(`${BASE}/import?account=${id}`);
  await page.setInputFiles("input[type=file]", pdfSample(file));
  await page.waitForSelector("text=Check what we found", { timeout: 120000 });
  const chip = await page.textContent(".chip:has-text('new')");
  check(money(chip) === expectNew, `${file}: preview finds ${expectNew} transactions (got "${chip}")`);
  return id;
}
const desjId = await importPdf({ institution: "Desjardins", name: "Compte personnel", type: "PERSONAL_CHEQUING", ownership: "PERSONAL", mask: "4410" }, "desjardins-francais.pdf", 4);
check(await page.isVisible("text=/recognised this as a Desjardins statement/"), "Desjardins PDF recognised");
check(await page.isVisible("text=checked every amount against its running balance"), "PDF amounts verified against the running balance");
await shot("14-import-pdf-preview");
await commit();
await go(`${BASE}/accounts/${desjId}`);
check(await page.isVisible("text=Matches your statement"), "French PDF statement reconciles automatically");

const scanId = await importPdf({ institution: "RBC Royal Bank", name: "Old Operating (scanned)", type: "BUSINESS_CHEQUING", mask: "4567" }, "scanned-chequing.pdf", 9);
check(await page.isVisible("text=/scanned statement, so we read it with text recognition/"), "scanned PDF is read with OCR and says so");
check(await page.isVisible("text=/J TREMBLAY DESIGN/") || (await page.locator("input[value*='TREMBLAY']").count()) > 0, "wrapped payee line joined from the scan");
await shot("15-import-scanned-preview");
await commit();
await go(`${BASE}/accounts/${scanId}`);
check(await page.isVisible("text=Matches your statement"), "scanned statement reconciles to the cent");
await shot("16-account-scanned");

// 11d. Desjardins business statement: several accounts + mortgage interest split
const multiId = await importPdf({ institution: "Desjardins", name: "Compte d'opérations", type: "BUSINESS_CHEQUING", mask: "3456" }, "desjardins-multicomptes.pdf", 9);
check(await page.isVisible("text=This statement covers several accounts"), "multi-account statement offers a section picker");
check(await page.isVisible("text=/\\$3,460.00 interest/"), "preview shows the mortgage interest / principal split");
await shot("17-import-desjardins-multi");
await commit();
await go(`${BASE}/transactions?account=${multiId}&month=2026-10`);
const multiSpent = money(await page.locator("div.card.px-4:has-text('Money spent')").first().textContent());
check(Math.abs(multiSpent - 3778.40) < 0.005, `mortgage interest counted as an expense, principal and card payment not (spent ${multiSpent}, expected 3778.40)`);
await go(`${BASE}/review`);
check(await page.isVisible("text=/loan payment was \\$3,460.00 of interest and \\$740.00 of principal/"), "review explains the automatic loan split");
await go(`${BASE}/accounts/${multiId}`);
check(await page.isVisible("text=Matches your statement"), "Desjardins statement reconciles");

// 11d2. Bulk import: several Scotiabank statements at once, filed by account number and type
await go(`${BASE}/import/bulk`);
await page.setInputFiles("[data-testid=bulk-input]", ["scotia-business-2026-10.pdf", "scotia-savings-2026-10.pdf", "scotia-business-2026-09.pdf"].map((f) => path.join(here, "..", "samples", "pdf", f)));
await page.waitForFunction(() => document.querySelectorAll("[data-testid=bulk-row]").length === 3 && !document.body.innerText.includes("Reading…"), null, { timeout: 60000 });
const bulkRows = await page.locator("[data-testid=bulk-row]").allTextContents();
check(bulkRows.every((r) => /Scotiabank/.test(r)) && bulkRows.filter((r) => /··9876/.test(r)).length === 2 && bulkRows.some((r) => /··5432.*business savings/i.test(r)), "bulk: bank, account number and savings vs chequing read from each statement");
check(bulkRows.every((r) => /balances match/.test(r)), "bulk: every Scotia statement adds up");
const choices = await page.locator("[data-testid=bulk-row] select").evaluateAll((els) => els.map((e) => e.options[e.selectedIndex].text));
check(choices.filter((c) => /New account: Business chequing ··9876/.test(c)).length === 2 && choices.some((c) => /New account: Business savings ··5432/.test(c)) && !choices.some((c) => /8812/.test(c)),
  `bulk: new accounts proposed, existing Scotia Visa not used (${choices.join(" | ")})`);
const periods = await page.locator("[data-testid=bulk-row] td:nth-child(3)").allTextContents();
check(periods[0].startsWith("Aug 31") && periods[1].startsWith("Sep 30"), `bulk: statements for the same account are in date order (${periods.join(" | ")})`);
await shot("20-bulk-import");
await page.click("[data-testid=bulk-import]");
await page.waitForSelector("text=/Imported \\d+ transactions? from 3 statements/", { timeout: 120000 });
check((await page.locator("[data-testid=bulk-done]").count()) === 3, "bulk: all three statements imported");
await go(`${BASE}/accounts`);
check(await page.isVisible("text=Business chequing ··9876") && await page.isVisible("text=Business savings ··5432"), "bulk: accounts created with their type and number");
await go(BASE + (await page.locator("a.card:has-text('Business chequing ··9876')").getAttribute("href")));
check(await page.isVisible("text=Matches your statement"), "bulk: Scotia statement reconciles to the cent");
// The same files again: recognised, routed to the accounts that now exist, and not imported twice.
await go(`${BASE}/import/bulk`);
await page.setInputFiles("[data-testid=bulk-input]", [path.join(here, "..", "samples", "pdf", "scotia-business-2026-10.pdf")]);
await page.waitForFunction(() => document.querySelectorAll("[data-testid=bulk-row]").length === 1 && !document.body.innerText.includes("Reading…"), null, { timeout: 60000 });
check(await page.isVisible("text=You already imported this exact file"), "bulk: a re-uploaded file is recognised and left out");

// 11d3. Bank connection (Plaid): automatic updates, no duplicates with imported statements
if (process.env.TEST_PLAID === "1") {
  const { startFakePlaid } = await import("./fake-plaid.mjs");
  const fake = await startFakePlaid(3999);
  const lt = await page.request.post(`${BASE}/api/bank/link-token`, { data: {} });
  check(lt.ok() && (await lt.json()).linkToken === "link-sandbox-test", "bank: a sign-in session can be opened");
  const ex = await page.request.post(`${BASE}/api/bank/exchange`, { data: { publicToken: "public-sandbox-test" } });
  const exBody = await ex.json();
  check(ex.ok() && exBody.sync?.added === 4, `bank: connected and new transactions brought in, the one already in the statement skipped (${JSON.stringify(exBody.sync)})`);
  await go(`${BASE}/accounts/connections`);
  check(await page.isVisible("text=Scotiabank") && (await page.locator("[data-testid=bank-feed-account]").count()) === 2, "bank: connection and its accounts listed");
  const feedRow = (mask) => page.locator("[data-testid=bank-feed-account]").filter({ has: page.locator("div.font-medium", { hasText: mask }) });
  const chqSel = feedRow("··9876").locator("select");
  check(/··9876/.test(await chqSel.evaluate((e) => e.options[e.selectedIndex].text)), "bank: account matched by bank and last 4 digits");
  const chqHref = await (await page.request.get(`${BASE}/accounts`)).text().then((h) => (h.match(/href="(\/accounts\/[a-z0-9]+)"[^>]*>(?:(?!<\/a>).)*Business chequing ··9876/s) || [])[1]);
  const countRows = async (q) => { const csv = await (await page.request.get(`${BASE}/api/export?q=${encodeURIComponent(q)}`)).text(); return csv.split("\n").filter((l) => l.includes(q)).length; };
  check(await countRows("RONA #12345") === 1, "bank: a transaction already imported from a statement isn't duplicated");
  // Map the card later: "New account" brings in its history.
  const cardRow = feedRow("··4242");
  await cardRow.locator("select").selectOption("new");
  await cardRow.locator("button:has-text('Save')").click();
  await page.waitForSelector("text=Saved and synced.", { timeout: 30000 });
  check(await countRows("HOME DEPOT #7051 MONTREAL") >= 1, "bank: a newly mapped account gets its history");
  // The bank changes things: the pending Amazon charge posts, Uber is cancelled, Hydro is corrected.
  await fetch("http://localhost:3999/__phase2", { method: "POST" });
  await go(`${BASE}/accounts/connections`);
  await page.locator("[data-testid=bank-connection]").first().locator("[data-testid=bank-sync]").click();
  await page.waitForSelector("[data-testid=bank-sync-result]", { timeout: 30000 });
  const syncText = await page.locator("[data-testid=bank-sync-result]").textContent();
  check(/0 new, 2 updated, 1 removed by the bank/.test(syncText), `bank: posted, corrected and cancelled transactions handled (${syncText})`);
  const amazon = (await (await page.request.get(`${BASE}/api/export?q=AMAZON.CA%20MARKETPLACE`)).text()).split("\n").filter((l) => l.includes("AMAZON.CA MARKETPLACE"));
  check(amazon.length === 1 && amazon[0].includes('"-52.30"') && amazon[0].includes('"Posted"'), `bank: the pending charge became the posted one, not a second row (${amazon.length})`);
  check((await (await page.request.get(`${BASE}/api/export?q=HYDRO-QUEBEC`)).text()).includes('"-145.00"'), "bank: a corrected amount is updated");
  await page.locator("[data-testid=bank-connection]").first().locator("[data-testid=bank-sync]").click();
  await page.waitForFunction(() => /0 new, 0 updated/.test(document.querySelector("[data-testid=bank-sync-result]")?.textContent ?? ""), null, { timeout: 30000 });
  check(true, "bank: syncing again brings nothing twice");
  await go(`${BASE}/accounts`);
  check(await page.isVisible("text=Updates automatically"), "bank: connected accounts show they update automatically");
  await shot("25-bank-connections");
  void chqHref;
  fake.close();
}

// 11e. Companies and buildings: kept apart on screen, all together in the bank book
await go(`${BASE}/settings`);
check(await page.locator("[data-testid=company]").count() === 1, "a new user starts with one company");
await page.fill("input[id^='co-']", "Exemple Immobilier Inc.");
await page.click("form:has(input[id^='co-']) button:has-text('Save')");
await page.waitForSelector("form:has(input[id^='co-']) >> text=Saved.", { timeout: 15000 });
await page.selectOption("#fy", "8");
await page.click("form:has(#fy) button:has-text('Save')");
await page.waitForSelector("form:has(#fy) >> text=Saved.", { timeout: 15000 });
for (const b of ["12 rue Principale", "40 avenue des Érables"]) {
  await page.fill("[data-testid=company] >> input[placeholder^='New building']", b);
  await page.click("[data-testid=company] >> button:has-text('Add building')");
  await page.waitForSelector(`text=${b} added.`, { timeout: 15000 });
}
await page.fill("#newCompany", "Exemple Gestion Inc.");
await page.click("button:has-text('Add company')");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=company]").length === 2, null, { timeout: 15000 });
check(true, "companies and buildings added in Settings");
await shot("18-settings-companies");
async function place(accountId, label) {
  await go(`${BASE}/accounts/${accountId}`);
  await page.selectOption("#placement", { label });
  await page.click("button:has-text('Save changes')");
  await page.waitForSelector("text=Saved.", { timeout: 15000 });
}
await place(ids.rbc, "12 rue Principale");
await place(ids.scotia, "40 avenue des Érables");
await place(ids.td, "Exemple Gestion Inc.");
// The Amex card is shared: it stays company-wide, and one purchase is assigned to a building.
await go(`${BASE}/transactions?account=${ids.amex}&month=2026-10&q=AMAZON`);
await page.click("table tbody tr:has-text('310.45') a");
await page.waitForSelector("#buildingId", { timeout: 15000 });
await page.selectOption("#buildingId", { label: "40 avenue des Érables" });
await page.click("button:has-text('Save building')");
await page.waitForSelector("text=Saved.", { timeout: 15000 });

const spentNow = async () => money(await page.locator("a:has-text('Money spent')").first().textContent());
async function viewScope(label) {
  await page.selectOption("[data-testid=scope-switch]", { label });
  await page.waitForFunction((l) => document.querySelector("h1")?.textContent?.includes(l), label.replace(" (all)", ""), { timeout: 15000 });
  await page.waitForLoadState("networkidle");
}
await go(`${BASE}/?month=2026-10`);
const allSpent = await spentNow();
const rows = await page.locator("[data-testid=scope-breakdown] tbody tr").allTextContents();
check(rows.length >= 5, `Overview splits the month by company and building (${rows.length} rows)`);
const companyRows = await page.locator("[data-testid=scope-breakdown] tbody tr:has(span.font-semibold) td:nth-child(2)").allTextContents();
const companySum = companyRows.map(money).reduce((a, b) => a + b, 0);
check(companyRows.length === 2 && Math.abs(companySum - allSpent) < 0.005, `company rows add up to the total, nothing doubled (${companySum} vs ${allSpent})`);
await shot("19-overview-by-building");
await viewScope("12 rue Principale");
check(Math.abs((await spentNow()) - oct.rbc) < 0.005, `building 1 shows only its own account's spending (${await spentNow()} vs ${oct.rbc.toFixed(2)})`);
await viewScope("40 avenue des Érables");
const b2 = oct.scotia + 310.45;
check(Math.abs((await spentNow()) - b2) < 0.005, `building 2 = its card + the purchase assigned from the shared card (${await spentNow()} vs ${b2.toFixed(2)})`);
await go(`${BASE}/spending?month=2026-10`);
check(await page.isVisible("h1:has-text('40 avenue des Érables')"), "Spending follows the chosen building");
await viewScope("Exemple Gestion Inc. (all)");
await go(`${BASE}/?month=2026-10`);
check(Math.abs((await spentNow()) - oct.td) < 0.005, `second company kept separate (${await spentNow()} vs ${oct.td.toFixed(2)})`);
await viewScope("All companies");
check(Math.abs((await spentNow()) - allSpent) < 0.005, "All companies shows everything again");
await go(`${BASE}/spending?month=2026-10&view=buildings`);
check(await page.isVisible("[data-testid=scope-breakdown]"), "Spending has a By building view");

// 11f. Rent roll and data analysis, under Reports
await go(`${BASE}/reports?month=2026-10`);
check(await page.isVisible("aside >> a:has-text('Rent roll')") && await page.isVisible("aside >> a:has-text('Data analysis')"), "Rent roll and Data analysis are under Reports in the side menu");
check(await page.isVisible("[role=tablist][aria-label=Reports] >> text=Rent roll"), "report pages have tabs");
await page.click("aside >> a:has-text('Rent roll')");
await page.waitForURL(/\/reports\/rent-roll/);
await page.click("a:has-text('Import my rent roll')");
await page.waitForURL(/\/reports\/rent-roll\/import/);
await page.setInputFiles("[data-testid=rentroll-input]", path.join(here, "..", "samples", "pdf", "rent-roll-stessa.pdf"));
await page.waitForSelector("[data-testid=rentroll-summary]", { timeout: 30000 });
check((await page.locator("text=Matches the report's total").count()) === 2, "rent roll: rent and balance due match the report's totals");
const bSel = page.locator("select[aria-label='Building for 12 rue Principale']");
check(/12 rue Principale/.test(await bSel.evaluate((e) => e.options[e.selectedIndex].text)), "rent roll: property matched to the existing building");
const acctLabel = await page.locator("select[aria-label='Rent account for 12 rue Principale'] option", { hasText: "··9876" }).first().textContent();
await page.selectOption("select[aria-label='Rent account for 12 rue Principale']", { label: acctLabel.trim() });
await page.click("[data-testid=rentroll-import]");
await page.waitForSelector("text=Rent roll imported", { timeout: 60000 });
await page.click("a:has-text('Open the rent roll')");
await page.waitForURL(/\/reports\/rent-roll$/);
await page.waitForLoadState("networkidle");
await shot("21-rent-roll");
check(await page.isVisible("a:has-text('Marie Tremblay')") && await page.isVisible("text=Empty unit"), "rent roll: tenants and empty units listed by building");
await page.locator("[data-testid=findings] summary").first().click().catch(() => {});
const findingsText = await page.locator("[data-testid=findings]").first().innerText();
check(/Tenants owe \$4,850\.00 according to your rent roll/.test(findingsText), "rent roll: balance due from the report is flagged");
check(/below similar units/.test(findingsText) || await page.isVisible("text=/below similar units/"), "rent roll: rent below similar units is flagged");
check(/no lease or rent on file/.test(findingsText) || await page.isVisible("text=/no lease or rent on file/"), "rent roll: tenant without a lease is flagged");
await page.click("a:has-text('Marie Tremblay')");
await page.waitForURL(/tenants\//);
check(await page.isVisible("text=matched automatically") && await page.isVisible("text=/1,250\.00/"), "rent roll: rent found in the Scotia deposits by amount");
await go(`${BASE}/reports/rent-roll`);
if (await page.locator("[data-testid=unmatched] li").count()) {
  const first = page.locator("[data-testid=unmatched] li").first();
  await first.locator("select").selectOption({ label: (await first.locator("select option", { hasText: "Sofia Lopez" }).textContent()).trim() });
  const before = await page.locator("[data-testid=unmatched] li").count();
  await first.locator("button:has-text('Save')").click();
  await page.waitForFunction((n) => document.querySelectorAll("[data-testid=unmatched] li").length === n - 1, before, { timeout: 15000 });
  check(true, "rent roll: an unmatched deposit can be assigned to a tenant");
} else check(false, "rent roll: unmatched deposits listed");
await go(`${BASE}/reports/analysis`);
await shot("22-data-analysis");
check(await page.isVisible("text=What you don't see") && (await page.locator("[data-testid=findings] li").count()) > 0, "data analysis: findings shown");
check(/12 rue Principale/.test(await page.locator("[data-testid=property-table]").innerText()), "data analysis: one row per property");
check((await page.locator("[data-testid=account-table] tbody tr").count()) >= 4, "data analysis: one row per account");
check(await page.isVisible("nav[aria-label=Sections] >> text=Accounts"), "data analysis: section navigation");

// 11g. Payee tracker: which months a payee wasn't paid
await go(`${BASE}/reports`);
check(await page.isVisible("aside >> a:has-text('Payee tracker')"), "Payee tracker is under Reports in the side menu");
// Only 2 service charges on record (Sep, Oct): too few to call it monthly by itself, so it's said to be a monthly bill here.
await go(`${BASE}/reports/payees?q=SERVICE%20CHARGE&dir=out&n=12&freq=MONTHLY`);
const payeeSummary = await page.locator("[data-testid=payee-summary]").innerText();
const statuses = await page.locator("[data-testid=payee-months] a").evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
if (process.env.TEST_PLAID === "1") check(/Nothing paid in November 2026/.test(payeeSummary) && statuses[statuses.length - 1] === "MISSING", `payee tracker: the missed month is shown (${payeeSummary.slice(0, 90)})`);
else check(/No month missed/.test(payeeSummary), "payee tracker: no month missed");
check(statuses.filter((x) => x === "NOT_STARTED").length >= 1 && !statuses.slice(0, -2).includes("MISSING"), "payee tracker: months before the first payment aren't counted as missed");
await shot("26-payee-tracker");
// The same payee treated as a yearly payment: the months between aren't missed.
await page.selectOption("#freq", "YEARLY");
await page.click("[data-testid=payee-frequency-form] button");
await page.waitForSelector("[data-testid=payee-type] [data-frequency=YEARLY]");
const yearly = await page.locator("[data-testid=payee-months] a").evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
check(!yearly.includes("MISSING") && yearly.includes("NOT_DUE") && /once a year/.test(await page.locator("[data-testid=payee-summary]").innerText()), "payee tracker: a yearly payment isn't missed in the months between");
// Overview by type: monthly bills vs one-time / occasional payments.
const types = await page.locator("[data-testid=payee-types] section").evaluateAll((els) => els.map((e) => e.getAttribute("data-type")));
check(["MONTHLY", "YEARLY", "ONE_TIME", "IRREGULAR"].every((t) => types.includes(t)), "payee tracker: payees are listed by type (monthly, yearly, one-time, no fixed schedule)");
const monthlyCount = await page.locator("[data-testid=payee-types] section[data-type=MONTHLY] li").count();
check(monthlyCount >= 3, `payee tracker: monthly bills are recognised (${monthlyCount})`);
const oneOff = page.locator("[data-testid=payee-types] section[data-type=ONE_TIME] li a, [data-testid=payee-types] section[data-type=IRREGULAR] li a").first();
if (await oneOff.count()) {
  await Promise.all([page.waitForURL(/payee=/), oneOff.click()]);
  await page.waitForSelector("[data-testid=payee-summary]");
  const st = await page.locator("[data-testid=payee-months] a").evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
  check(!st.includes("MISSING") && /never counted as missed|no month is counted as missed/i.test(await page.locator("[data-testid=payee-summary]").innerText() + await page.locator("[data-testid=payee-frequency-form]").innerText()), "payee tracker: one-time payments are never counted as missed");
}
// Saving a type on a payee: it's remembered, and can be put back to automatic.
await go(`${BASE}/reports/payees`);
const bill = page.locator("[data-testid=payee-types] section[data-type=MONTHLY] li a").first();
await Promise.all([page.waitForURL(/payee=/), bill.click()]);
await page.waitForSelector("[data-testid=payee-type]");
const billUrl = page.url();
check((await page.getAttribute("[data-testid=payee-type] [data-frequency]", "data-frequency")) === "MONTHLY" && /detected/.test(await page.locator("[data-testid=payee-type]").innerText()), "payee tracker: a bill paid every month is detected as monthly");
await page.selectOption("#freq", "ONE_TIME");
await page.click("[data-testid=payee-frequency-form] button");
await page.waitForSelector("[data-testid=payee-type] [data-frequency=ONE_TIME]");
await go(billUrl);
check((await page.getAttribute("[data-testid=payee-type] [data-frequency]", "data-frequency")) === "ONE_TIME" && /as you chose/.test(await page.locator("[data-testid=payee-type]").innerText()), "payee tracker: the type you choose for a payee is remembered");
await page.selectOption("#freq", "AUTO");
await page.click("[data-testid=payee-frequency-form] button");
await page.waitForSelector("[data-testid=payee-type] [data-frequency=MONTHLY]");
await go(billUrl);
check((await page.getAttribute("[data-testid=payee-type] [data-frequency]", "data-frequency")) === "MONTHLY", "payee tracker: back to automatic");
await shot("27-payee-types");

await go(`${BASE}/reports?month=2026-10`);
check(await page.isVisible("text=Bank book for your accountant"), "bank book download offered on Reports");
const fyStart = await page.locator("#bb-start").inputValue();
check(fyStart === "2026-08", `fiscal year follows the August start (got ${fyStart})`);
const bb = await page.request.get(`${BASE}/api/export/bankbook?start=2026-08&detail=grouped`);
check(bb.ok() && /accounting_2026-2027\.xlsx/.test(bb.headers()["content-disposition"] ?? ""), "bank book downloads as accounting_2026-2027.xlsx");
{
  const { createRequire: cr } = await import("node:module");
  const ExcelJS = cr(path.join(here, "..", "package.json"))("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await bb.body()));
  const sheets = wb.worksheets.map((w) => w.name);
  check(sheets[0] === "SUMMARY" && sheets.length >= 8, `one sheet per account plus SUMMARY (${sheets.join(", ")})`);
  const ws = wb.getWorksheet(sheets.find((n) => n !== "SUMMARY"));
  const hdr = [1, 2, 3, 4, 5, 6, 7, 8].map((c) => ws.getCell(4, c).value);
  check(JSON.stringify(hdr) === JSON.stringify(["Date", "#", "Name", "Description", "inv. #", "Debit", "Credit", "Balance"]), "columns match the accountant's template");
  check(ws.getCell(1, 1).value === "Exemple Immobilier Inc.", "company name printed on each block");
  const blockCompanies = new Set(wb.worksheets.filter((w) => !["SUMMARY", "BUILDINGS"].includes(w.name)).map((w) => w.getCell(1, 1).value));
  check(blockCompanies.has("Exemple Immobilier Inc.") && blockCompanies.has("Exemple Gestion Inc."), "one workbook holds both companies, each block with its own company name");
  const s = wb.getWorksheet("SUMMARY");
  check(String(s.getCell("A1").value).startsWith("SUMMARY 2026-2027 ALL COMPANIES"), "SUMMARY title");
  const col = (c) => s.getColumn(c).values.map((v) => (v && typeof v === "object" ? v.formula ?? v.result : v));
  check(col(1).includes("EXEMPLE IMMOBILIER INC.") && col(1).includes("EXEMPLE GESTION INC.") && col(1).includes("TOTAL ALL COMPANIES"), "SUMMARY grouped by company with a grand total");
  check(col(2).some((f) => typeof f === "string" && /!F\d+$/.test(f)), "SUMMARY totals are live formulas into each sheet");
  const bs = wb.getWorksheet("BUILDINGS");
  const names = bs ? bs.getColumn(2).values : [];
  check(!!bs && names.includes("12 rue Principale") && names.includes("40 avenue des Érables"), "BUILDINGS sheet lists every building's money in and spent");
}

// 12. Export
const resp = await page.request.get(`${BASE}/api/export?month=2026-10`);
const csv = await resp.text();
check(resp.ok() && csv.split("\n").length > 30, "CSV export works");
check(csv.split("\n")[0].includes('"Company","Building"') && csv.includes("Exemple Gestion Inc.") && csv.includes("12 rue Principale"), "CSV export includes every company, with Company and Building columns");

// 12a. Yearly overview: the fiscal year (August start) adds up its months
let monthsSum = 0;
for (const m of ["2026-08", "2026-09", "2026-10", "2026-11"]) { await go(`${BASE}/?month=${m}`); monthsSum += money(await page.locator("a:has-text('Money spent')").first().textContent()); }
await go(`${BASE}/?month=2026-10`);
await page.click("[role=tablist][aria-label=Period] >> text=Year");
await page.waitForURL(/view=year/);
await page.waitForLoadState("networkidle");
const yearSpent = money(await page.locator("a:has-text('Money spent')").first().textContent());
check(Math.abs(yearSpent - monthsSum) < 0.01, `yearly overview = the months added up (${yearSpent} vs ${monthsSum.toFixed(2)})`);
check(await page.isVisible("text=/fiscal 2026–2027/"), "yearly overview follows the fiscal year");
await shot("23-overview-year");

// 12c. Organize: everything in its company and building from a plain-words plan
await go(`${BASE}/settings/organize`);
await page.fill("[data-testid=organize-plan]", "Exemple Immobilier Inc.: Exemple Immobilier, Business Amex, Operating, Scotia Visa | 12 rue Principale, 40 avenue des Érables, 99 rue Nouvelle\nExemple Gestion Inc.: Personal Chequing |");
await page.click("[data-testid=organize-preview]");
await page.waitForSelector("[data-testid=organize-result]", { timeout: 60000 });
const orgText = await page.locator("[data-testid=organize-result]").innerText();
check(/99 rue Nouvelle\s+created/.test(orgText) && /Business chequing ··9876/.test(orgText) && /statements are addressed to EXEMPLE IMMOBILIER INC/i.test(orgText), "organize: preview shows buildings to create and why each account goes where");
await page.click("[data-testid=organize-apply]");
await page.waitForSelector("text=Everything is organized", { timeout: 60000 });
await go(`${BASE}/accounts`);
const sections = await page.locator("[data-testid=company-section]").allInnerTexts();
check(sections.length >= 2 && sections.some((t) => t.startsWith("Exemple Immobilier Inc.") && t.includes("12 RUE PRINCIPALE")) && sections.some((t) => t.startsWith("Exemple Gestion Inc.") && t.includes("Personal Chequing")), "accounts page: separate section per company, grouped by building");
await shot("24-accounts-by-company");

// 12b. Header buttons: switch view mode, then sign out
await go(`${BASE}/`);
const modeBefore = await page.locator("header button[title^='Switch between']").locator("span.bg-violet-600").count();
await page.click("header button[title^='Switch between']");
await page.waitForFunction((was) => document.querySelectorAll("header button[title^='Switch between'] span.bg-violet-600").length !== was, modeBefore, { timeout: 15000 });
check(true, "header Simple/Accountant switch works");
await page.click("header button[title^='Switch between']"); // back to the previous mode
await page.waitForFunction((was) => document.querySelectorAll("header button[title^='Switch between'] span.bg-violet-600").length === was, modeBefore, { timeout: 15000 });

// 13. Mobile layout
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${BASE}/?month=2026-10`);
await mp.screenshot({ path: path.join(SHOTS, "12-mobile-overview.png"), fullPage: true });
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(overflow <= 1, `no horizontal scroll on phone (overflow ${overflow}px)`);
check(await mp.isVisible("nav.fixed[aria-label=Main] >> text=Review"), "bottom navigation on phone");
await mp.goto(`${BASE}/transactions?month=2026-10`);
await mp.screenshot({ path: path.join(SHOTS, "13-mobile-transactions.png"), fullPage: true });

await go(`${BASE}/`);
await page.click("header button[aria-label='Sign out']");
await page.waitForURL(/\/login/, { timeout: 15000 });
check(true, "sign out works");

// 14. Forgotten password: recover access without losing any data
const txnsBefore = (await (await page.request.get(`${BASE}/api/export`)).text()); // signed out: not allowed
check(!txnsBefore.includes("Transaction ID"), "data isn't visible while signed out");
await page.fill("#email", email);
await page.fill("#password", "not my password at all");
await page.click("button:has-text('Sign in')");
await page.waitForSelector("text=/Forgot your password/", { timeout: 15000 });
await page.click("a:has-text('Forgot your password?')");
await page.waitForURL(/forgot-password/);
await page.fill("#email", email);
await page.click("button:has-text('Get a reset link')");
await page.waitForSelector("text=Your reset link is in the Terminal", { timeout: 15000 });
check(true, "forgot password page explains where the link is");
const { execFileSync } = await import("node:child_process");
const cli = execFileSync("node", ["scripts/reset-password.mjs", email], { cwd: path.join(here, ".."), env: { ...process.env, APP_URL: BASE }, encoding: "utf8" });
const link = cli.match(/https?:\/\/\S+\/reset-password\?token=\S+/)?.[0];
check(!!link && cli.includes(email), "npm run reset-password lists the account and prints a one-time link");
await go(link);
await page.fill("#password", "a brand new password");
await page.fill("#confirm", "a brand new password");
await page.click("button:has-text('Save new password')");
await page.waitForURL(`${BASE}/`, { timeout: 15000 });
await page.waitForLoadState("networkidle");
const after = await (await page.request.get(`${BASE}/api/export`)).text();
check(after.split("\n").length > 30, "after the reset you're signed in and every transaction is still there");
await go(link);
check(await page.isVisible("text=This link doesn't work any more"), "a reset link works only once");
await go(`${BASE}/`);
await page.click("header button[aria-label='Sign out']");
await page.waitForURL(/\/login/, { timeout: 15000 });
await page.fill("#email", email);
await page.fill("#password", "correct horse battery");
await page.click("button:has-text('Sign in')");
await page.waitForSelector("text=/don't match/", { timeout: 15000 });
await page.fill("#password", "a brand new password");
await page.click("button:has-text('Sign in')");
await page.waitForURL(`${BASE}/`, { timeout: 15000 });
check(true, "old password no longer works, the new one does");

// Supplier check: a supplier's statement against your bank transactions.
await go(`${BASE}/import/bulk`);
await page.setInputFiles("[data-testid=bulk-input]", [path.join(here, "..", "samples", "pdf", "wealthsimple-chequing.pdf")]);
await page.waitForFunction(() => document.querySelectorAll("[data-testid=bulk-row]").length === 1 && !document.body.innerText.includes("Reading…"), null, { timeout: 60000 });
await page.click("[data-testid=bulk-import]");
await page.waitForSelector("text=/Imported \\d+ transactions? from 1 statement/", { timeout: 120000 });
await go(`${BASE}/reports/suppliers`);
check(await page.isVisible("aside >> a:has-text('Suppliers')"), "Suppliers is under Reports in the side menu");
// Bulk: a supplier's statement, two of their invoices and a bank statement dropped together.
const sp = (f) => path.join(here, "..", "samples", "pdf", f);
const pile = ["supplier-statement-pronto.pdf", "invoice-pronto-1015.pdf", "invoice-pronto-1030.pdf", "scotia-business-2026-10.pdf"].map(sp);
await page.setInputFiles("[data-testid=supplier-import-input]", pile);
await page.waitForFunction(() => document.querySelectorAll("[data-testid=supplier-import-results] li").length === 4 && !/…$/.test(document.querySelector("[data-testid=supplier-import-results] p")?.textContent ?? ""), null, { timeout: 120000 });
const imp = await page.locator("[data-testid=supplier-import-results]").innerText();
check(/1 statement and 2 invoices added · 1 not added/.test(imp), `supplier import: statements and invoices sorted in one drop (${imp.split("\n")[0]})`);
check(/scotia-business-2026-10\.pdf\s+This is a bank statement/.test(imp), "supplier import: a bank statement dropped by mistake is sent back to the bank import");
check(/statement\s+PRONTO RENOVATION INC\. · 2026-11-11 · owes \$1,350\.00 · 1 of 3 payments in your bank · 1 not found/.test(imp), "supplier import: the statement is checked right away");
await page.waitForSelector("[data-testid=statement-table] tbody tr");
const stRow = page.locator("[data-testid=statement-table] tbody tr").first();
check((await stRow.getAttribute("data-found")) === "1" && (await stRow.getAttribute("data-total")) === "3" && (await stRow.getAttribute("data-not-found")) === "1", "supplier import: the statement is kept and listed under its supplier");
check((await page.locator("[data-testid=supplier-card]").count()) === 1, "supplier import: statement and invoices of the same supplier are filed together");
const invRows = await page.locator("[data-testid=invoice-table] tbody tr").evaluateAll((els) => els.map((e) => [e.querySelector("td")?.textContent?.trim(), e.getAttribute("data-status"), e.textContent]));
const paidRow = invRows.find((r) => r[0] === "1015"), laterRow = invRows.find((r) => r[0] === "1030");
check(paidRow?.[1] === "PAID" && /Oct 14, 2026/.test(paidRow[2]) && /Wealthsimple/.test(paidRow[2]), `invoices: the one paid by e-transfer is matched to that payment (${paidRow?.[1]})`);
check(laterRow?.[1] === "UNKNOWN" && /\$39\.14/.test(laterRow[2]) && /\$78\.08/.test(laterRow[2]), `invoices: GST and QST read; a newer one can't be called unpaid before its bank statement is imported (${laterRow?.[1]})`);
const pdfRes = await page.request.get(BASE + (await page.locator("[data-testid=invoice-table] a[href^='/api/invoices/']").first().getAttribute("href")));
check(pdfRes.ok() && pdfRes.headers()["content-type"] === "application/pdf" && (await pdfRes.body()).subarray(0, 4).toString() === "%PDF", "invoices: the original PDF can be opened");
// The same pile again: nothing imported twice.
await page.setInputFiles("[data-testid=supplier-import-input]", pile.slice(0, 3));
await page.waitForFunction(() => document.querySelectorAll("[data-testid=supplier-import-results] li").length === 3 && !/…$/.test(document.querySelector("[data-testid=supplier-import-results] p")?.textContent ?? ""), null, { timeout: 120000 });
check((await page.locator("[data-testid=supplier-import-results] li", { hasText: "already imported" }).count()) === 3 && (await page.locator("[data-testid=invoice-table] tbody tr").count()) === 2 && (await page.locator("[data-testid=statement-table] tbody tr").count()) === 1, "supplier import: files imported again are recognised and kept once");
await shot("28-suppliers");
// The statement's own page: the full check.
await Promise.all([page.waitForURL(/\/reports\/suppliers\/statements\//), stRow.locator("a").first().click()]);
await page.waitForSelector("[data-testid=supplier-verdict]");
const verdict = await page.locator("[data-testid=supplier-verdict]").innerText();
check(/1 of 3 payments/.test(verdict) && /1 not found/.test(verdict) && /1 can't be checked yet/.test(verdict), `supplier statement: found, not found and not-yet-checkable payments (${verdict})`);
const supRows = await page.locator("[data-testid=supplier-lines] tbody tr").evaluateAll((els) => els.map((e) => [e.getAttribute("data-kind"), e.getAttribute("data-status")]));
check(JSON.stringify(supRows.filter(([k]) => k === "PAYMENT").map(([, st]) => st)) === JSON.stringify(["NO_STATEMENT", "FOUND", "NOT_FOUND"]), `supplier statement: each payment line has its result (${JSON.stringify(supRows)})`);
check(/Wealthsimple/.test(await page.locator("[data-testid=supplier-lines] tr[data-status=FOUND]").innerText()), "supplier statement: the matching bank payment and its account are shown");
check((await page.locator("[data-testid=supplier-due]").innerText()).includes("1,350.00") && /Adds up/.test(await page.locator("[data-testid=supplier-math]").innerText()), "supplier statement: amount due read and their math checked");
check(/1,350\.00/.test(await page.locator("[data-testid=supplier-open]").innerText()), "supplier statement: what's still owed, by invoice");
const onFile = await page.locator("[data-testid=supplier-lines] tr[data-kind=INVOICE]").allInnerTexts();
check(/Invoice on file/.test(onFile.find((t) => /1015/.test(t)) ?? "") && /Invoice on file/.test(onFile.find((t) => /1030/.test(t)) ?? "") && /No copy on file/.test(onFile.find((t) => /1001/.test(t)) ?? ""),
  "supplier statement: their invoice lines are matched to the invoices you have");
await shot("29-supplier-statement");
await page.fill("#name", "Pronto Reno");
await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/reports/suppliers/statements/")), page.click("[data-testid=statement-name-form] button")]);
await go(page.url());
check((await page.inputValue("#name")) === "Pronto Reno" && await page.isVisible("[data-testid=supplier-verdict]"), "supplier statement: the name on your bank statements can be saved");
// The Payee tracker points to what's on file for that payee.
await go(`${BASE}/reports/payees?q=PRONTO&dir=out&n=12`);
check(/1 statement and 2 invoices from PRONTO on file/.test(await page.locator("[data-testid=payee-docs]").innerText().catch(() => "")), "payee tracker: links to the payee's statements and invoices");
// Removing an invoice and a statement.
await go(`${BASE}/reports/suppliers`);
await page.locator("[data-testid=invoice-table] tbody tr").filter({ hasText: "1030" }).locator("button[aria-label^='Remove']").click();
await page.waitForFunction(() => document.querySelectorAll("[data-testid=invoice-table] tbody tr").length === 1, null, { timeout: 15000 });
await Promise.all([page.waitForURL(/\/reports\/suppliers\/statements\//), page.locator("[data-testid=statement-table] a").first().click()]);
await Promise.all([page.waitForURL(/\/reports\/suppliers$/), page.click("button:has-text('Remove this statement')")]);
await page.waitForLoadState("networkidle");
check((await page.locator("[data-testid=statement-table]").count()) === 0 && (await page.locator("[data-testid=invoice-table] tbody tr").count()) === 1, "supplier import: an invoice and a statement can be removed");

// Portfolio: financing, units, TAL, capex, calendar — building by building.
await go(`${BASE}/`);
await page.selectOption("[data-testid=scope-switch]", { label: "All companies" }).catch(() => {});
await page.waitForLoadState("networkidle");
await go(`${BASE}/portfolio`);
check(await page.isVisible("aside >> a:has-text('Portfolio')") && await page.isVisible("aside >> a:has-text('Arrears & TAL')"), "Portfolio and its pages are in the side menu");
for (const [id, v] of [["#fiveYearRate", "5.00"], ["#talGuideline", "3.10"], ["#maxLtv", "75"], ["#minDcr", "1.10"], ["#amortYears", "25"]]) await page.fill(id, v);
await page.click("form:has(#fiveYearRate) button:has-text('Save')");
await page.waitForSelector("text=Every building is recalculated", { timeout: 15000 });
async function addMortgage(building, balance) {
  await page.selectOption("#b-new", { label: building });
  for (const [id, v] of [["#l-new", "Desjardins"], ["#bal-new", balance], ["#ba-new", "2025-07-01"], ["#r-new", "3.43"], ["#a-new", "25"], ["#m-new", "2030-07-01"]]) await page.fill(id, v);
  await page.click("form:has(#l-new) button:has-text('Add mortgage')");
  await page.waitForSelector(`text=Mortgage saved for ${building}`, { timeout: 15000 });
  await go(`${BASE}/portfolio`);
}
await addMortgage("12 rue Principale", "1000000");
await addMortgage("40 avenue des Érables", "600000");
async function setFinance(building, value, noi) {
  const row = page.locator(`[data-testid=dcr-table] tr[data-building='${building}']`);
  await row.locator("summary").click();
  if (value) await row.locator("input[name=value]").fill(value);
  await row.locator("input[name=noi]").fill(noi);
  await row.locator("button:has-text('Save')").click();
  await page.waitForSelector(`text=Saved for ${building}`, { timeout: 15000 });
  await go(`${BASE}/portfolio`);
}
await setFinance("12 rue Principale", "2000000", "90000");
await setFinance("40 avenue des Érables", "", "30000");
const dcrOf = async (b) => Number(await page.locator(`[data-testid=dcr-table] tr[data-building='${b}'] td:nth-child(4) [data-dcr]`).getAttribute("data-dcr"));
const strong = await dcrOf("12 rue Principale"), weakDcr = await dcrOf("40 avenue des Érables");
const blendedTxt = await page.locator("[data-testid=dcr-blended]").innerText();
check(strong > 1.4 && weakDcr < 1.1 && /1\.2\d/.test(blendedTxt), `DCR by building, not blended (${strong} and ${weakDcr}; blended ${blendedTxt.match(/\d\.\d\d/)?.[0]})`);
check(/40 avenue des Érables.*below 1\.10.*blended 1\.2\d hides it/s.test(await page.locator("[data-testid=dcr-weak]").innerText()) && (await page.locator(`[data-testid=dcr-table] tr[data-building='40 avenue des Érables'] .bg-red-100`).count()) >= 1, "the weak building is flagged red, and the blended number is shown to hide it");
const changes = await page.locator("[data-testid=renewals] tr[data-mortgage]").evaluateAll((els) => els.map((e) => Number(e.querySelector("[data-change]")?.getAttribute("data-change"))));
check(changes.length === 2 && changes.every((x) => x > 0) && /next Jul 1, 2030/.test(await page.locator("[data-testid=renewals]").innerText()), `renewal countdown: each mortgage re-priced at today's rate, payment change shown (${changes.map((x) => (x / 100).toFixed(0)).join(", ")} $/yr)`);
const release = Number(await page.locator("[data-testid=refi] tr[data-building='12 rue Principale'] [data-release]").getAttribute("data-release"));
check(release > 10000000 && /limited by income/.test(await page.locator("[data-testid=refi] tr[data-building='12 rue Principale']").innerText()), `refinance headroom by building (${(release / 100).toFixed(0)} $ could be released)`);
await shot("30-portfolio-financing");
// The mortgage printed on the Desjardins statement imported earlier is on Financing by itself.
const fromStmt = await page.locator("[data-testid=mortgages] li[data-source=statement]").innerText().catch(() => "");
check(/Desjardins PR 1/.test(fromStmt) && /\$1,199,260\.00/.test(fromStmt) && /3\.46%/.test(fromStmt) && /renews Oct 7, 2030/.test(fromStmt) && /interest \$3,460\.00, principal \$740\.00/.test(fromStmt), `financing: mortgage read from the statement (${fromStmt.replace(/\s+/g, " ").slice(0, 160)})`);
if (await page.locator("[data-testid=mortgages-unassigned]").count()) {
  const un = page.locator("[data-testid=mortgages-unassigned] li").filter({ hasText: "Desjardins PR 1" });
  await un.locator("select[name=buildingId]").selectOption({ label: "99 rue Nouvelle" });
  await un.locator("button:has-text('Save')").click();
  await page.waitForFunction(() => !document.querySelector("[data-testid=mortgages-unassigned]")?.textContent?.includes("Desjardins PR 1"), null, { timeout: 15000 });
  await go(`${BASE}/portfolio`);
}
check(/Desjardins PR 1/.test(await page.locator("[data-testid=renewals]").innerText()) && /Oct 7, 2030/.test(await page.locator("[data-testid=renewals]").innerText()), "financing: the statement's mortgage is in the renewal countdown once its building is chosen");

await go(`${BASE}/portfolio/units`);
const emptyRow = page.locator("[data-testid=vacancy] tr[data-vacant='1']").filter({ hasText: "Unit 04" });
await emptyRow.locator("summary").click();
await emptyRow.locator("input[name=since]").fill("2026-10-01");
await emptyRow.locator("input[name=rent]").fill("1100");
await emptyRow.locator("button:has-text('Save')").click();
await page.waitForSelector("[data-testid=vacancy] >> text=Empty since Oct 1, 2026", { timeout: 15000 });
const lostTxt = await page.locator("[data-testid=vacancy] tr[data-vacant='1']").filter({ hasText: "Unit 04" }).innerText();
check(/\$\d[\d,]*\.\d\d/.test(lostTxt) && /\t\d{2,}\t/.test(lostTxt), `vacancy: days empty and rent lost so far (${lostTxt.replace(/\s+/g, " ")})`);
const marie = page.locator("[data-testid=increases] tr").filter({ hasText: "Marie Tremblay" });
check(/\$1,250\.00 → \$1,288\.00/.test(await marie.innerText()), "rent increase planner: TAL guideline applied to the lease (rounded down)");
check(/Jan 1, 2027 – Mar 31, 2027/.test(await marie.innerText()), "rent increase planner: notice window 3 to 6 months before the lease ends");
await marie.locator("summary").click();
await marie.locator("input[name=sentAt]").fill("2026-11-15");
await marie.locator("button:has-text('Save')").click();
await page.waitForFunction(() => [...document.querySelectorAll("[data-testid=increases] tr")].some((r) => r.textContent.includes("Marie Tremblay") && r.getAttribute("data-status") === "SENT"), null, { timeout: 15000 });
check(true, "rent increase planner: notice recorded");
await shot("31-portfolio-units");

await go(`${BASE}/portfolio/tal`);
await page.selectOption("#t-new", { label: (await page.locator("#t-new option", { hasText: "Jean Gagnon" }).first().textContent()).trim() });
for (const [id, v] of [["#no-new", "123456"], ["#c-new", "1960"], ["#sa-new", "500"], ["#sd-new", "2026-09-30"]]) await page.fill(id, v);
await page.fill("#h-new", "2026-12-08T09:30");
await page.click("form:has(#no-new) button:has-text('Open the file')");
await page.waitForSelector("text=TAL file saved", { timeout: 15000 });
await go(`${BASE}/portfolio/tal`);
const talTxt = await page.locator("[data-testid=tal-files] li[data-overdue='1']").innerText().catch(() => "");
check(/Jean Gagnon/.test(talTxt) && /file 123456/.test(talTxt) && /due Sep 30, 2026 · NOT PAID/.test(talTxt) && /Dec 8, 2026/.test(talTxt), "TAL tracker: amount, hearing date, and a missed settlement deadline flagged");

await go(`${BASE}/portfolio/capex`);
const card = page.locator("[data-testid=capex-building]").filter({ hasText: "12 rue Principale" }).first();
await card.locator("summary:has-text('Plan work')").click();
await card.locator("input[name=title]").first().fill("Roof replacement");
await card.locator("input[name=estimate]").first().fill("40000");
await card.locator("form:has(input[name=title]) button:has-text('Add')").first().click();
await page.waitForSelector("text=Roof replacement", { timeout: 15000 });
await card.locator("input[name=amount]").fill("25000");
await card.locator("button:has-text('Add to reserve ledger')").click();
await page.waitForFunction(() => document.querySelector("[data-testid=capex-building] [data-gap]")?.getAttribute("data-gap") === "1500000", null, { timeout: 15000 });
check(true, "capex and reserve: planned work against the reserve balance ($15,000 short)");
await card.locator("summary:has-text('Add a rebate claim')").click();
await card.locator("input[name=equipment]").last().fill("Heat pump, unit 02");
await card.locator("input[name=claim]").last().fill("5000");
await card.locator("form:has(input[name=equipment]) button:has-text('Add')").last().click();
await page.waitForSelector("[data-testid=rebates] li[data-status=TO_SUBMIT] >> text=Heat pump, unit 02", { timeout: 15000 });
check(true, "rebate tracker: LogisVert claim added, pending");
await shot("32-portfolio-capex");

await go(`${BASE}/portfolio/calendar`);
await page.selectOption("#kind", "MUNICIPAL_TAX");
await page.fill("#title", "Municipal taxes, 1st installment");
await page.fill("#date", "2027-03-01");
await page.fill("#amount", "8000");
await page.click("form:has(#title) button:has-text('Add')");
await page.waitForSelector("text=Added to the calendar", { timeout: 15000 });
await go(`${BASE}/portfolio/calendar`);
const cal = await page.locator("[data-testid=calendar]").innerText();
check(/March 2027[\s\S]*Municipal tax[\s\S]*Municipal taxes, 1st installment/i.test(cal) && /TAL hearing: Jean Gagnon/.test(cal), "calendar: tax installment, TAL hearing in date order");
check(/Jean Gagnon: settlement payment due/.test(await page.locator("[data-testid=calendar-late]").innerText().catch(() => "")), "calendar: missed settlement deadline shown as past due");
await shot("33-portfolio-calendar");

// Operations (daily ERP): contacts, work orders, bills to pay, tasks, Today.
const dayPlus = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
await go(`${BASE}/ops`);
check(await page.isVisible("aside >> a:has-text('Operations')") && await page.isVisible("aside >> a:has-text('Work orders')") && await page.isVisible("[data-testid=today-stats]"), "Operations and Today are in the side menu");
await go(`${BASE}/ops/contacts`);
for (const [id, v] of [["#n-new", "Luc Exemple"], ["#co-new", "Plomberie Exemple Inc."], ["#t-new", "plumber"], ["#p-new", "514-555-0100"]]) await page.fill(id, v);
await page.click("form:has(#n-new) button:has-text('Add contact')");
await page.waitForSelector("text=Luc Exemple saved", { timeout: 15000 });
await go(`${BASE}/ops/contacts`);
check(await page.isVisible("[data-contact='Luc Exemple'] >> text=514-555-0100"), "contacts: contractor added with phone");
// A work order started from a tenant's page.
await go(`${BASE}/reports/rent-roll`);
await Promise.all([page.waitForURL(/\/tenants\//), page.locator("a:has-text('Marie Tremblay')").first().click()]);
await Promise.all([page.waitForURL(/\/ops\/work-orders\?tenant=/), page.click("[data-testid=tenant-new-wo]")]);
check(/Marie Tremblay/.test(await page.locator("#tn-new").evaluate((e) => e.options[e.selectedIndex].text)), "work order: started from the tenant's page with the tenant filled in");
await page.fill("#t-new", "Leaking tap in the kitchen");
await page.selectOption("#c-new", "PLUMBING");
await page.selectOption("#p-new", "URGENT");
await page.selectOption("#co-new", { label: (await page.locator("#co-new option", { hasText: "Luc Exemple" }).textContent()).trim() });
await page.fill("#s-new", dayPlus(2));
await page.fill("#e-new", "250");
await page.click("form:has(#t-new) button:has-text('Create work order')");
await page.waitForSelector("text=/Work order WO-\\d+ created/", { timeout: 15000 });
await go(`${BASE}/ops/work-orders`);
const wo = page.locator("[data-testid=wo-list] li[data-status=NEW]").filter({ hasText: "Leaking tap" }).first();
const woText = await wo.innerText();
check(/WO-\d+/.test(woText) && /12 rue Principale/.test(woText) && /Marie Tremblay/.test(woText) && /Luc Exemple/.test(woText) && /Urgent/.test(woText), "work order: building, unit and tenant from the tenant; contractor and priority shown");
await go(`${BASE}/ops`);
check(/Leaking tap/.test(await page.locator("[data-testid=today-work]").innerText()), "Today: the urgent work order is listed");
await go(`${BASE}/portfolio/calendar`);
check(/Work order[\s\S]*Leaking tap in the kitchen \(Luc Exemple\)/.test(await page.locator("[data-testid=calendar]").innerText()), "calendar: the scheduled repair is on the calendar");
await go(`${BASE}/ops/work-orders`);
await page.locator("[data-testid=wo-list] li").filter({ hasText: "Leaking tap" }).first().locator("button:has-text('Scheduled')").click();
await page.waitForFunction(() => [...document.querySelectorAll("[data-testid=wo-list] li")].some((l) => l.textContent.includes("Leaking tap") && l.getAttribute("data-status") === "SCHEDULED"), null, { timeout: 15000 });
await page.locator("[data-testid=wo-list] li").filter({ hasText: "Leaking tap" }).first().locator("button:has-text('Mark done')").click();
await page.waitForFunction(() => ![...document.querySelectorAll("[data-testid=wo-list] li")].some((l) => l.textContent.includes("Leaking tap") && l.getAttribute("data-status") !== "DONE"), null, { timeout: 15000 });
await go(`${BASE}/ops/work-orders?show=all`);
check((await page.locator("[data-testid=wo-list] li[data-status=DONE]").filter({ hasText: "Leaking tap" }).count()) === 1, "work order: scheduled, then done in one click each");
await shot("34-ops-work-orders");
// Bills to pay: one entered by hand overdue and paid by cheque; one due in a few days.
await go(`${BASE}/ops/bills`);
async function enterBill(supplier, total, date, due) {
  await page.fill("#supplier", supplier); await page.fill("#total", total); await page.fill("#invoiceDate", date);
  if (due) await page.fill("#dueDate", due);
  await page.click("form:has(#supplier) button:has-text('Add bill')");
  await page.waitForSelector(`text=Bill from ${supplier} added`, { timeout: 15000 });
  await go(`${BASE}/ops/bills`);
}
await enterBill("Deneigement Exemple", "450", dayPlus(-40), "");
await enterBill("Assurances Exemple", "1200", dayPlus(-5), dayPlus(4));
const overdueTxt = await page.locator("[data-testid=bills-overdue]").innerText().catch(() => "");
const weekTxt = await page.locator("[data-testid=bills-this_week], [data-testid=bills-today]").first().innerText().catch(() => "");
check(/Deneigement Exemple/.test(overdueTxt) && /\$450\.00/.test(overdueTxt) && /Assurances Exemple/.test(weekTxt), "bills: overdue and due-this-week bills sorted by due date");
await go(`${BASE}/ops`);
check(/Assurances Exemple/.test(await page.locator("[data-testid=today-bills]").innerText()) && /Deneigement Exemple/.test(await page.locator("[data-testid=today-bills]").innerText()), "Today: bills overdue and due this week");
await go(`${BASE}/ops/bills`);
const overdueBill = page.locator("[data-testid=bills-overdue] li").filter({ hasText: "Deneigement Exemple" });
await overdueBill.locator("summary").click();
await overdueBill.locator("select[name=method]").selectOption("Cheque");
await overdueBill.locator("input[name=ref]").fill("1042");
await overdueBill.locator("button:has-text('Mark paid')").click();
// Once paid it leaves the overdue list (its confirmation goes with it).
await page.waitForFunction(() => !document.querySelector("[data-testid=bills-overdue]")?.textContent?.includes("Deneigement Exemple"), null, { timeout: 15000 });
await go(`${BASE}/ops/bills`);
check(!(await page.locator("[data-testid=bills-overdue]").count()) && /Deneigement Exemple[\s\S]*Cheque 1042/.test(await page.locator("[data-testid=bills-paid]").innerText()), "bills: a cheque payment recorded; the bill moves to paid");
await go(`${BASE}/reports/suppliers`);
check(/Deneigement Exemple/.test(await page.locator("[data-testid=supplier-card]").filter({ hasText: "Deneigement Exemple" }).innerText().catch(() => "")) && (await page.locator("[data-testid=supplier-card]").filter({ hasText: "Deneigement Exemple" }).locator("tr[data-status=PAID]").count()) === 1, "suppliers: the hand-entered bill is filed under its supplier, paid");
await shot("35-ops-bills");
// Tasks on Today.
await go(`${BASE}/ops`);
await page.fill("[data-testid=today-tasks] input[name=title]", "Call the insurer about the renewal");
await page.click("[data-testid=today-tasks] button:has-text('Add')");
await page.waitForSelector("[data-testid=today-tasks] >> text=Call the insurer about the renewal", { timeout: 15000 });
check(true, "Today: a task added for today");
await shot("36-ops-today");
await page.click("[data-testid=today-tasks] button[aria-label='Done: Call the insurer about the renewal']");
await page.waitForFunction(() => !document.querySelector("[data-testid=today-tasks]")?.textContent?.includes("Call the insurer"), null, { timeout: 15000 });
await go(`${BASE}/ops/tasks?show=all`);
check(await page.isVisible("li.line-through >> text=Call the insurer about the renewal"), "tasks: ticked off from Today, kept as done");

// Website maintenance requests → work orders (the website's inbox, stood in for by a file in tests).
const { writeFileSync } = await import("node:fs");
const ref = `EB-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-TST1`;
writeFileSync(path.join(here, ".website-inbox.json"), JSON.stringify([{
  id: "1", date: new Date().toISOString(), subject: "[Maintenance – Emergency] 12 rue Principale – Unit 01 – Plumbing",
  text: [`Reference: ${ref}`, "Urgency: Emergency", "Category: Plumbing", "Building: 12 rue Principale", "Unit: 01", "Tenant: Marie Tremblay", "Email: marie.tremblay@example.com",
    "Phone: 514-555-0101", "Permission to enter: Yes — may enter if absent", "Access times: Weekdays after 5 pm", "Photos: 1 attached", "Language: Français",
    "Description: Water is leaking under the kitchen sink. It started this morning."].join("\n"),
  photos: [{ filename: "sink.png", contentType: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" }],
}]));
await go(`${BASE}/ops/work-orders`);
await page.click("[data-testid=wo-website] button:has-text('Receive the website')");
await page.waitForSelector("[data-testid=wo-from-website]", { timeout: 30000 });
const web = await page.locator("[data-testid=wo-list] li").filter({ has: page.locator("[data-testid=wo-from-website]") }).first().innerText();
check(new RegExp(ref).test(web) && /Plumbing: Water is leaking under the kitchen sink/.test(web) && /Marie Tremblay/.test(web) && /514-555-0101/.test(web) && /may enter if absent/.test(web) && /Weekdays after 5 pm/.test(web) && /Urgent/.test(web) && /12 rue Principale · Unit 01/.test(web),
  `website request: a work order with building, unit, tenant, urgency, contact and access (${web.replace(/\s+/g, " ").slice(0, 400)})`);
const photo = await page.request.get(BASE + (await page.locator("[data-testid=wo-from-website] a[href^='/api/work-orders/files/']").first().getAttribute("href")));
check(photo.ok() && photo.headers()["content-type"] === "image/png", "website request: the photo is attached");
await page.click("[data-testid=wo-website] button:has-text('Check the website now')");
await page.waitForSelector("text=No new request from the website", { timeout: 30000 });
check((await page.locator("[data-testid=wo-from-website]").count()) === 1, "website request: never imported twice");
await shot("37-website-requests");

// Rent increase notices: prepared by the agent, vetted, sent through Pronotif, answered.
await go(`${BASE}/portfolio/notices`);
check(await page.isVisible("aside >> a:has-text('Rent notices')"), "Rent notices is in the Portfolio menu");
const jean = page.locator("[data-testid=notices-to-vet] li[data-notice='Jean Gagnon']");
check(await jean.count() === 1 && /\$980\.00 → \$1,010\.00/.test(await jean.innerText()) && /Jan 1, 2027 and Mar 31, 2027/.test(await jean.innerText()), "notice agent: prepared at the TAL percentage (rounded down), with its window");
check(/percentage each January/.test(await page.locator("[data-testid=notice-agent]").innerText()), "notice agent: warns that next year's TAL percentage comes in January");
const pdf = await page.request.get(BASE + (await jean.locator("[data-testid=notice-pdf]").first().getAttribute("href")));
const pdfBytes = await pdf.body();
check(pdf.ok() && pdf.headers()["content-type"] === "application/pdf" && pdfBytes.subarray(0, 4).toString() === "%PDF" && pdfBytes.length > 3000, "notice agent: the notice PDF (TAL model) can be previewed");
await jean.locator("input[type=checkbox]").check();
await page.click("[data-testid=notices-to-vet] button:has-text('Approve selected')");
await page.waitForSelector("text=/Add the landlord's address and phone/", { timeout: 15000 });
check(true, "notice agent: can't approve before the landlord's address and phone are set");
const landlord = page.locator("[data-testid=notice-landlord] form").filter({ hasText: "Exemple Immobilier Inc." });
await landlord.locator("input[name=address]").fill("200 avenue des Exemples, Montréal (Québec) H0H 0H0");
await landlord.locator("input[name=phone]").fill("514-555-0000");
await landlord.locator("input[name=signatory]").fill("Rosa Martin");
await landlord.locator("button:has-text('Save')").click();
await page.waitForSelector("text=Saved for Exemple Immobilier Inc.", { timeout: 15000 });
await go(`${BASE}/portfolio/notices`);
await page.locator("[data-testid=notices-to-vet] li[data-notice='Jean Gagnon'] input[type=checkbox]").check();
await page.click("[data-testid=notices-to-vet] button:has-text('Approve selected')");
await page.waitForSelector("[data-testid=notices-ready] li[data-notice='Jean Gagnon']", { timeout: 15000 });
const zipRes = await page.request.get(`${BASE}/api/rent-notices/pack`);
const JSZip = createRequire(import.meta.url)("jszip");
const zip = await JSZip.loadAsync(await zipRes.body());
const csvText = await zip.file("destinataires.csv")?.async("string");
check(zipRes.ok() && Object.keys(zip.files).some((f) => /Jean-Gagnon\.pdf$/.test(f)) && /Jean Gagnon/.test(csvText ?? "") && /1010\.00/.test(csvText ?? ""), "notice agent: approved notices download for Pronotif (PDFs + recipient list)");
await page.fill("#proof", "PN-123456");
await page.click("[data-testid=notices-ready] button:has-text('Record the selected as sent')");
await page.waitForSelector("[data-testid=notices-sent] li[data-notice='Jean Gagnon']", { timeout: 15000 });
check(/by Pronotif · PN-123456/.test(await page.locator("[data-testid=notices-sent] li[data-notice='Jean Gagnon']").innerText()), "notice agent: sent through Pronotif, with its proof number");
const sentRow = page.locator("[data-testid=notices-sent] li[data-notice='Jean Gagnon']");
await sentRow.locator("select[name=response]").selectOption("REFUSED");
await sentRow.locator("button:has-text('Record')").click();
await page.waitForSelector("[data-testid=notices-answered] li[data-notice='Jean Gagnon']", { timeout: 15000 });
check(/Refused.*apply to the TAL by/.test(await page.locator("[data-testid=notices-answered] li[data-notice='Jean Gagnon']").innerText()), "notice agent: a refusal shows the deadline to apply to the TAL");
await go(`${BASE}/ops/tasks`);
check(await page.isVisible("text=/Jean Gagnon refused the increase: apply to the TAL/") && await page.isVisible("text=/Vet \\d+ rent increase notices? prepared for you/"), "tasks: vet the notices; apply to the TAL after a refusal");
await shot("38-rent-notices");
// The notice links to the tenant's profile: lease, what they owe, notices, TAL case, work orders.
await go(`${BASE}/portfolio/notices`);
await Promise.all([page.waitForURL(/\/reports\/rent-roll\/tenants\//), page.locator("[data-testid=notices-answered] li[data-notice='Jean Gagnon'] [data-testid=notice-tenant-link]").click()]);
await page.waitForSelector("[data-testid=tenant-profile]");
const prof = await page.locator("[data-testid=tenant-profile]").innerText();
check(/Jean Gagnon/.test(await page.locator("h1").innerText()) && /Lease[\s\S]*2027/i.test(prof) && /\$980\.00/.test(prof) && /from your bank statements/.test(prof) && /open TAL case/.test(prof), `tenant profile: contact, lease, rent, what's owed and TAL cases at a glance (${prof.replace(/\s+/g, " ").slice(0, 200)})`);
const tn = await page.locator("[data-testid=tenant-notices]").innerText();
check(/Answered/.test(tn) && /\$980\.00 → \$1,010\.00/.test(tn) && /Pronotif · PN-123456/.test(tn) && /refused/.test(tn) && /apply to the TAL by/.test(tn) && (await page.locator("[data-testid=tenant-notices] a[href^='/api/rent-notices/']").count()) >= 1, "tenant profile: the rent notice, its sending, the answer and the TAL deadline, with the PDF");
const tt = await page.locator("[data-testid=tenant-tal]").innerText();
check(/File 123456/.test(tt) && /Hearing/.test(tt) && /NOT PAID/.test(tt), "tenant profile: the TAL case with its hearing and missed settlement");
await shot("39-tenant-profile");
await go(`${BASE}/reports/rent-roll`);
await Promise.all([page.waitForURL(/\/tenants\//), page.locator("a:has-text('Marie Tremblay')").first().click()]);
check(/Leaking tap in the kitchen|Plumbing: Water is leaking/.test(await page.locator("[data-testid=tenant-work]").innerText().catch(() => "")) && /website/.test(await page.locator("[data-testid=tenant-work]").innerText().catch(() => "")), "tenant profile: their work orders, including website requests");
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
