/** Statement or invoice? Sorting the documents a supplier or payee sends you. Pure. */
import { INSTITUTION_KEYWORDS } from "./parsers/pdf";
import { readSupplierStatement, type SourceLine, type SupplierStatement } from "./supplier";

export type DocKind = "STATEMENT" | "INVOICE";

const STATEMENT_TITLE = /([eé]tat de compte|statement of account|account statement|customer statement|\bstatement\b|relev[eé] de compte|relev[eé] client)/i;
const INVOICE_TITLE = /\b(facture|invoice|bill|re[çc]u|receipt)\b/i;

/** Wording only a bank's own statement has. Three different kinds of them (two with a bank's name) = a bank statement. */
const BANK_SIGNS = [
  /account (number|no\.?)\s*:?\s*[\d-]{4,}|num[eé]ro de compte|\btransit\b|\bfolio\b/i,
  /withdrawals|retraits|debits\b|d[eé]bits\b/i,
  /deposits|d[eé]p[oô]ts|credits\b|cr[eé]dits\b/i,
  /opening balance|closing balance|solde d'ouverture|solde de cl[oô]ture|solde (pr[eé]c[eé]dent|report[eé])|balance forward|\b[a-z]{3}\s\d{1,2} balance/i,
  /interest earned|int[eé]r[eê]ts? (gagn[eé]s|cr[eé]dit[eé]s)|posted date|post date|date d'inscription|credit limit|limite de cr[eé]dit|activity report|transaction history|historique des transactions|relev[eé] d'op[eé]rations/i,
];
/** A credit card statement: its new balance, with a previous balance, minimum payment or card number. */
const CARD = [/new balance|nouveau solde/i, /previous balance|solde pr[eé]c[eé]dent|ancien solde|minimum payment|paiement minimum|account ending|card ?member|titulaire de (la )?carte|payment due date|date d'[eé]ch[eé]ance du paiement/i];
const RENT_ROLL = /rent roll|r[oô]le (de|des) loyers?|liste des loyers|rent schedule/i;

/**
 * Statement or invoice? A bank's own statement is recognised (and sent back to the bank import).
 * Otherwise the title at the top decides; with no title, several dated lines with amounts = a statement.
 */
export function classifyDoc(lines: SourceLine[], tabular: boolean): { kind: DocKind | "BANK" | "RENT_ROLL"; statement: SupplierStatement } {
  const statement = readSupplierStatement(lines);
  const top = lines.slice(0, 12).map((l) => l.text).join(" ");
  const all = lines.map((l) => l.text).join(" ");
  const signs = BANK_SIGNS.filter((re) => re.test(all)).length;
  const bankName = INSTITUTION_KEYWORDS.some(([re]) => re.test(all)) || /\bcaisse\b|\bbanque\b|\bbank\b|credit union/i.test(top);
  if (signs >= 3 || (signs >= 2 && bankName) || CARD.every((re) => re.test(all))) return { kind: "BANK", statement };
  if (RENT_ROLL.test(top)) return { kind: "RENT_ROLL", statement };
  if (tabular) return { kind: "STATEMENT", statement };
  if (STATEMENT_TITLE.test(top) && statement.entries.length >= 1) return { kind: "STATEMENT", statement };
  if (INVOICE_TITLE.test(top)) return { kind: "INVOICE", statement };
  return { kind: statement.entries.filter((e) => e.kind !== "OPENING").length >= 3 ? "STATEMENT" : "INVOICE", statement };
}
