# LedgerIQ

Financial reconciliation and spending intelligence for business owners. Import bank and card
statements, and LedgerIQ combines supplier names, separates real spending from money moving
between your own accounts, reconciles statements, and explains each month in plain language.
Every total can be clicked through to the transactions behind it.

## What's in it

- **Five sections:** Overview, Spending, Accounts, Review, Reports. Accountant tools sit under
  *Advanced* and only appear in Accountant mode.
- **Statement import:** drag and drop CSV, Excel (.xlsx), OFX/QFX or PDF, including scanned PDFs.
  It recognises RBC, TD, CIBC, Desjardins, Scotiabank, BMO, National Bank and Amex layouts, and
  works out columns, date order and sign conventions for other banks. You see a preview and can fix
  rows, types, categories, signs and column mapping before anything is saved. The original file is
  kept, encrypted, for the audit trail.
- **Duplicate protection:** re-uploading a statement imports nothing twice. Near-matches are flagged
  for review and never deleted. A duplicate is only ever excluded from totals, and can be restored.
- **Supplier consolidation:** "AMZN MKTP CA", "AMAZON.CA" and "Amazon Marketplace" become
  *Amazon*, with confidence scores, learned aliases, rename and combine. Supplier and category are
  separate, so one supplier can cover several categories.
- **Categories:** a default tree you can extend. Classification order is your rules, then your past
  choices, then supplier defaults, known suppliers and description patterns. Your own choices are
  never overwritten.
- **Correct accounting treatment:** card payments, transfers and loan repayments are linked across
  accounts and never counted as spending. Refunds net against spending.
- **Reconciliation:** opening + inflows - outflows = closing, with the correct sign for credit cards
  and lines of credit. It explains likely causes of a difference, and offers audited balance
  corrections in Accountant mode.
- **Analytics:** month-over-month changes, rolling averages, year over year, recurring charges and
  price increases, unusual purchases, a heatmap, and statement coverage (which months are missing
  or partial).
- **Questions:** "How much did we spend on Amazon this year?" Answers come from database queries
  and link to their source transactions. Claude can optionally help interpret harder questions;
  it never produces the numbers.
- **Accountant mode:** general journal and trial balance from the same ledger, manual journal
  entries, chart of accounts with category mapping and tax treatment, splits, and the full audit log.
- **Bank book for your accountant (Excel):** Reports → *Bank book*. It has one sheet per account and one
  block per month with *Date · # · Name · Description · inv. # · Debit · Credit · Balance*, plus opening and
  closing balances, yearly `=SUM` totals and a SUMMARY sheet linked to them. The fiscal year start, company
  name, the account number shown on each sheet (Accounts) and the "#" codes (Accountant View → Chart of
  accounts) are all configurable. Lines are summarised per supplier per month (rent as one line, mortgage as
  Interest and Capital), or exported one per transaction.
- **Currencies:** CAD and USD accounts keep their own currency. Conversion only uses exchange rates
  you enter. Without one, those amounts are left out of totals and the app tells you.

## Run it locally

Requirements: Node 22+, PostgreSQL 14+.

```bash
npm install
cp .env.example .env          # set DATABASE_URL and ENCRYPTION_KEY (command to generate it is in the file)
npm run dev                   # http://localhost:3000 (applies database updates automatically)
```

Create an account, add a bank account or card, then import a statement. Fictional sample
statements are in `samples/`.

Optional: set `ANTHROPIC_API_KEY` to let Claude interpret questions the built-in rules don't
understand.

### If something doesn't work

```bash
npm run doctor            # checks .env, the encryption key and the database, and says what to fix
npm run doctor -- --fix   # also creates the ledgeriq database user, database and tables if they're missing
```

## How PDFs are read

PDFs are read from their layout, not just their text. Each amount is matched to the column it sits
under (Withdrawals / Deposits / Amount / Balance, or Retrait / Dépôt / Solde), payee lines that
wrap onto a second line are joined, and every sign is checked against the printed running balance.
The reader also picks up the statement period, the opening and closing balances, and the account's
last four digits, so the statement can be reconciled straight after import.

Statements that cover several accounts (common at Desjardins) are split into sections. The main
account is imported, and the preview lets you choose another. Loan or mortgage sections aren't
imported as transactions. Instead, their interest and principal columns are used to split the
matching loan payment, so the interest counts as an expense and the principal as paying down the
loan. The split is explained in Review and can be changed.

Scanned (image-only) PDFs are rendered and read with Tesseract OCR, using English and French language
data bundled in `node_modules`, so no network access is needed. They then go through the same reader,
and the preview asks the user to confirm each amount. A two-page scan takes about 4 seconds. OCR is
optional at deploy time: if its packages are missing, the app says so and asks for a CSV or OFX.

## Tests

```bash
npm test                      # unit tests for the calculation engines
npm run build && INSECURE_COOKIES=1 npm start -- -p 3100 &
BASE_URL=http://localhost:3100 npm run test:e2e   # full browser workflow (Playwright)
```

The browser test registers a user, imports all four sample statements, re-imports one, and checks
totals against values computed independently from the files. It also checks drill-downs, transfer
linking, questions, review, reconciliation, duplicate exclude/restore, receipts, splits, supplier
combining, export, and the phone layout.

## Not included yet

- OCR on very poor scans (faxes, phone photos) will need manual corrections in the preview.
- Shared rate-limit storage. The sign-in limiter is per server process.
- Multi-user workspaces. Each login has its own books.

## Website maintenance requests → work orders

The Emerald website delivers each maintenance request to its Gmail inbox. LedgerIQ reads them from that inbox
(nothing on the website changes) and files each one as a work order, with the tenant matched by unit, the
category and urgency, the tenant's contact, access times, permission to enter and photos.

1. Create a Gmail **app password** for the website's inbox (Google Account → Security → 2-Step Verification →
   App passwords) and make sure IMAP is on (Gmail → Settings → Forwarding and POP/IMAP).
2. In this folder: `npm run connect-website` (asks for the address and app password, checks them, saves them
   in `.env` on this computer only). Restart LedgerIQ.
3. Operations → Work orders → **Receive the website's requests in this account**. Checked every 5 minutes.

Only `imap.gmail.com` is allowed through the local-only guard, and only once connected. Requests brought in get
the Gmail label `LedgerIQ-imported`; nothing is deleted.

## Rent increase notices

Portfolio → Rent notices. The notice agent prepares each lease's notice 45 days before its window opens, on the
TAL's model notice (TAL-806, with the TAL-810 reply form), at the TAL percentage entered on Financing (rounded
down). You vet and approve; approved notices download as a ZIP (one PDF per tenant + `destinataires.csv`) to
send through Pronotif or by registered mail; then you record when they went out and each tenant's answer.
