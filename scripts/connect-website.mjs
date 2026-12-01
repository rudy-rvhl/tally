#!/usr/bin/env node
/**
 * Connect your website's maintenance requests to LedgerIQ (once).
 *
 * The website delivers every maintenance request to its Gmail inbox. LedgerIQ reads them from that inbox
 * with a Gmail *app password* (Google Account → Security → 2-Step Verification → App passwords) and turns
 * each one into a work order. This asks for the address and app password, checks that they work, and
 * saves them in .env on this computer only. Nothing is changed on the website.
 *
 *   npm run connect-website
 */
import fs from "node:fs";
import readline from "node:readline";
import { ImapFlow } from "imapflow";

const ENV = ".env";
const ask = (q, hidden = false) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); else rl.output.write("*"); };
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a.trim()); });
});

const current = fs.existsSync(ENV) ? fs.readFileSync(ENV, "utf8") : "";
const get = (k) => current.match(new RegExp(`^${k}="?([^"\\n]*)"?$`, "m"))?.[1];
console.log("\nConnect the website's maintenance requests to LedgerIQ\n");
console.log("You need an app password for the website's Gmail inbox: sign in to that Google account,");
console.log("Google Account → Security → 2-Step Verification → App passwords → create one named “LedgerIQ”.\n");
const saved = get("WEBSITE_INTAKE_IMAP_USER");
const user = (await ask(`Inbox address of the website (the Gmail that receives the requests)${saved ? ` [${saved}]` : ""}: `)) || saved || "";
if (!/^[^@\s]+@[^@\s]+$/.test(user)) { console.error("\nEnter the full Gmail address. Nothing was saved."); process.exit(1); }
const pass = (await ask("App password (16 letters, typing is hidden): ", true)).replace(/\s+/g, "");
if (pass.length < 16) { console.error("\nThat doesn't look like a Gmail app password (16 letters). Nothing was saved."); process.exit(1); }

process.stdout.write("Checking the inbox… ");
const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
try {
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  let n = 0;
  try { n = ((await client.search({ since: new Date(Date.now() - 60 * 86400000), subject: "[Maintenance" }, { uid: true })) || []).length; } finally { lock.release(); }
  await client.logout();
  console.log(`OK. ${n} maintenance request${n === 1 ? "" : "s"} in the last 60 days.`);
} catch (e) {
  console.log("failed.");
  console.error(`\nGmail refused the login (${e.responseText || e.message}). Check the address and app password, and that IMAP is on`);
  console.error("(Gmail → Settings → See all settings → Forwarding and POP/IMAP → Enable IMAP). Nothing was saved.");
  process.exit(1);
}

let out = current.split(/\r?\n/).filter((l) => !/^WEBSITE_INTAKE_IMAP_(USER|PASSWORD)=/.test(l)).join("\n").replace(/\n*$/, "\n");
out += `WEBSITE_INTAKE_IMAP_USER="${user}"\nWEBSITE_INTAKE_IMAP_PASSWORD="${pass}"\n`;
fs.writeFileSync(ENV, out, { mode: 0o600 });
console.log("\nSaved in .env (on this computer only). Restart LedgerIQ, then in Operations → Work orders choose");
console.log("“Receive the website's requests in this account”. New requests then arrive every few minutes.\n");
