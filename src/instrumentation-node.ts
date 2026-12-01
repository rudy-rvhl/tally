/** Server start (Node.js only). */
import { repairBalanceRows, splitTransferPayees } from "./lib/services/repair";

try {
  await repairBalanceRows();
  await splitTransferPayees();
  // Re-reading statements can take a little while (OCR): in the background, so the app opens right away.
  import("./lib/services/repair").then((m) => m.rereadMisreadStatements())
    // Then mortgages printed on statements imported before they were read (once per file).
    .then(() => import("./lib/services/mortgageSync")).then((m) => m.readMortgagesFromStoredStatements())
    .catch((e) => console.warn("LedgerIQ: statement re-read skipped:", (e as Error).message.split("\n")[0]));
} catch (e) {
  // Never stop the app from starting (e.g. the database isn't reachable yet).
  console.warn("LedgerIQ: the automatic statement check was skipped:", (e as Error).message.split("\n")[0]);
}

// Bank connections: update now, then every few hours while the app is running.
const g = globalThis as unknown as { ledgeriqBankTimer?: ReturnType<typeof setInterval> };
const { plaidConfigured } = await import("./lib/services/plaid");
if (plaidConfigured() && !g.ledgeriqBankTimer) {
  // Between 1 hour and 20 days (longer timers overflow in Node and would fire constantly).
  const hours = Math.min(480, Math.max(1, Number(process.env.BANK_SYNC_HOURS) || 4));
  const run = async () => {
    try {
      const { syncAll } = await import("./lib/services/bankfeed");
      const results = Object.values(await syncAll());
      const added = results.reduce((a, r) => a + r.added, 0);
      if (added) console.log(`  LedgerIQ: ${added} new transaction(s) from your bank connections.`);
      if (results.some((r) => r.needsLogin)) console.log("  LedgerIQ: a bank asks you to sign in again (Accounts → Bank connections).");
    } catch (e) {
      console.warn("LedgerIQ: bank update skipped:", (e as Error).message.split("\n")[0]);
    }
  };
  setTimeout(run, 15_000); // let the app finish starting first
  g.ledgeriqBankTimer = setInterval(run, hours * 3600_000);
}

// Website maintenance requests: check the inbox every few minutes while the app is running.
const gi = globalThis as unknown as { ledgeriqIntakeTimer?: ReturnType<typeof setInterval> };
const { intakeConfigured } = await import("./lib/services/intake");
if (intakeConfigured() && !gi.ledgeriqIntakeTimer) {
  const minutes = Math.min(60, Math.max(1, Number(process.env.WEBSITE_INTAKE_MINUTES) || 5));
  const pull = async () => {
    try { const { pullWebsiteRequests } = await import("./lib/services/intake"); await pullWebsiteRequests(); }
    catch (e) { console.warn("LedgerIQ: website requests not checked:", (e as Error).message.split("\n")[0]); }
  };
  setTimeout(pull, 20_000);
  gi.ledgeriqIntakeTimer = setInterval(pull, minutes * 60_000);
}

// Rent increase notice agent: prepare the notices coming due (you vet and send them). At start, then twice a day.
const gn = globalThis as unknown as { ledgeriqNoticeTimer?: ReturnType<typeof setInterval> };
if (!gn.ledgeriqNoticeTimer) {
  const prepare = async () => {
    try { const { prepareRentNotices } = await import("./lib/services/noticeAgent"); await prepareRentNotices(); }
    catch (e) { console.warn("LedgerIQ: rent notices not prepared:", (e as Error).message.split("\n")[0]); }
  };
  setTimeout(prepare, 30_000);
  gn.ledgeriqNoticeTimer = setInterval(prepare, 12 * 3600_000);
}
