/**
 * The rent increase notice as a PDF, laid out after the Tribunal administratif du logement's model notice
 * "Avis d'augmentation de loyer et de modification d'une autre condition du bail" (TAL-806-E, 2026-05): page 1
 * filled in, page 2 the "Informations" that are an integral part of the notice (mandatory content), and page 3
 * the TAL's model reply (TAL-810-E) pre-filled for the tenant. One PDF per tenant (each co-tenant gets their own).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { ymd } from "./notice";

export interface NoticeData {
  /** Everyone on the lease (shown on the notice), and who this copy is for. */
  tenantNames: string[]; recipient: string;
  dwelling: string;
  currentRentCents: number; newRentCents: number;
  renewalStart: string; renewalEnd: string;
  otherChanges?: string | null;
  landlordName: string; landlordAddress: string; landlordPhone: string;
  /** Date written next to the landlord's signature (YYYY-MM-DD), or empty to date it by hand. */
  noticeDate?: string | null;
}

const W = 612, H = 792, M = 40;
// Standard PDF fonts only know Windows-1252: replace the few characters outside it.
const safe = (s: string) => s.replace(/[  ]/g, " ").replace(/[‐-‒]/g, "-").replace(/[^\x00-\xff–—‘’“”…€Œœ]/g, "?");
const money = (c: number) => safe((c / 100).toLocaleString("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

class Writer {
  page: PDFPage; y: number;
  constructor(public doc: PDFDocument, public f: PDFFont, public b: PDFFont) { this.page = doc.addPage([W, H]); this.y = H - M; }
  text(s: string, x: number, y: number, size = 9, font = this.f, color = rgb(0, 0, 0)) { this.page.drawText(safe(s), { x, y, size, font, color }); }
  /** Wrapped paragraph from the current position; returns the height used. */
  para(s: string, opts: { size?: number; font?: PDFFont; x?: number; width?: number; gap?: number } = {}) {
    const size = opts.size ?? 9, font = opts.font ?? this.f, x = opts.x ?? M, width = opts.width ?? W - 2 * M;
    for (const block of safe(s).split("\n")) {
      let line = "";
      for (const word of block.split(" ")) {
        const t = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(t, size) > width && line) { this.page.drawText(line, { x, y: this.y, size, font }); this.y -= size * 1.3; line = word; }
        else line = t;
      }
      this.page.drawText(line, { x, y: this.y, size, font }); this.y -= size * 1.3;
    }
    this.y -= opts.gap ?? 4;
  }
  line(x1: number, x2: number, y = this.y) { this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.6, color: rgb(0.3, 0.3, 0.3) }); }
  /** A filled-in field: value on a line, caption underneath. */
  field(value: string, caption: string, x = M, width = W - 2 * M) {
    let size = 10;
    while (size > 6 && this.b.widthOfTextAtSize(safe(value), size) > width - 4) size -= 0.5; // long values shrink to fit their line
    this.text(value, x + 2, this.y + 2, size, this.b);
    this.line(x, x + width);
    this.text(caption, x, this.y - 9, 7, this.f, rgb(0.35, 0.35, 0.35));
    this.y -= 24;
  }
  box(x: number, y: number, checked: boolean) {
    this.page.drawRectangle({ x, y: y - 1, width: 8, height: 8, borderWidth: 0.7, borderColor: rgb(0, 0, 0) });
    if (checked) this.text("X", x + 1.4, y, 8, this.b);
  }
  dateBoxes(isoDate: string | null, x: number) {
    const [a, mo, j] = isoDate ? ymd(isoDate) : ["", "", ""];
    this.text(`${a || "        "}   ${mo || "    "}   ${j || "    "}`, x, this.y + 2, 10, this.b);
    this.line(x, x + 90);
    this.text("Année      Mois      Jour", x, this.y - 9, 7, this.f, rgb(0.35, 0.35, 0.35));
  }
  footer(left: string, right: string) {
    this.text(left, M, 24, 7, this.f, rgb(0.35, 0.35, 0.35));
    this.text(right, W - M - this.f.widthOfTextAtSize(safe(right), 7), 24, 7, this.f, rgb(0.35, 0.35, 0.35));
  }
}

const NOTICE_INFO = `Le locataire qui reçoit cet avis a le choix entre trois réponses :
     1.  J'accepte le renouvellement du bail avec ses modifications;
     2.  Je refuse les modifications proposées et je renouvelle mon bail;
     3.  Je ne renouvelle pas mon bail et je quitterai le logement à la fin du bail.`;
const REFUSAL_RULE = "Le locataire qui refuse les modifications ou qui a l’intention de quitter le logement à la fin du bail doit en aviser le locateur dans le mois de la réception de l’avis de modification du bail. S’il omet de le faire, il est réputé avoir accepté la reconduction du bail aux conditions proposées par le locateur.";
const MUST_LEAVE = `Le refus des modifications proposées oblige le locataire à quitter le logement à la fin du bail dans les cas suivants (art. 1945 et 1955 C.c.Q.) :
     1.  la section du bail relative aux restrictions au droit à la fixation du loyer et à la modification du bail indique que le logement est situé dans une coopérative d’habitation;
     2.  la section du bail relative aux restrictions au droit à la fixation du loyer et à la modification du bail indique que le logement est situé dans un immeuble construit ou dont l'affectation a été changée depuis cinq ans ou moins.
Dans ce dernier cas, si le bail a été conclu après le 20 février 2024 et que l’immeuble était prêt à l’usage auquel il est destiné après cette date, le locateur doit également, pour invoquer la restriction au droit à la fixation du loyer à l’encontre du locataire, indiquer au bail le loyer maximal qu’il pourra imposer dans les 5 années qui suivent la date à laquelle l’immeuble était prêt à l’habitation.`;

export async function noticePdf(d: NoticeData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(`Avis d’augmentation de loyer — ${d.recipient}`));
  doc.setSubject("Avis d’augmentation de loyer et de modification d’une autre condition du bail (modèle TAL-806-E)");
  const f = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold);

  // ---------- page 1: the notice
  const p = new Writer(doc, f, b);
  p.text("Avis d’augmentation de loyer et de", W - M - b.widthOfTextAtSize("Avis d’augmentation de loyer et de", 13), p.y, 13, b); p.y -= 16;
  p.text("modification d’une autre condition du bail", W - M - b.widthOfTextAtSize("modification d’une autre condition du bail", 13), p.y, 13, b); p.y -= 20;
  p.para("Cet avis est donné suivant les articles 1942 et 1943 du Code civil du Québec ainsi que suivant le Règlement sur le contenu obligatoire de l’avis de modification du bail d’un logement. Il doit être transmis individuellement à chacun des locataires concernés. Le locateur devrait conserver une copie et une preuve de réception de l’avis donné.\nLes informations qui se trouvent au verso font partie intégrante de cet avis.", { size: 8.5, gap: 8 });
  p.text("Avis à :", M, p.y, 10, b); p.y -= 16;
  const names = d.tenantNames.length ? d.tenantNames : [d.recipient];
  for (const n of names.slice(0, 4)) p.field(n, "(Nom du locataire)");
  if (names.length < 2) p.field("", "(Nom du locataire)");
  p.field(d.dwelling, "(Adresse du logement loué)");
  p.text("Au renouvellement de votre bail, j’entends modifier la ou les conditions suivantes :", M, p.y, 9.5, b); p.y -= 16;
  p.text("Montant du loyer (cochez la case appropriée)", M + 6, p.y, 9, b); p.y -= 14;
  const inc = d.newRentCents - d.currentRentCents;
  const opt = (checked: boolean, s: string) => { p.box(M + 10, p.y, checked); p.text(s, M + 24, p.y, 9); p.y -= 13; };
  opt(true, `Votre loyer actuel de ${money(d.currentRentCents)} $ sera augmenté à ${money(d.newRentCents)} $. (Indiquer le nouveau loyer)`);
  p.text("OU", M + 24, p.y, 7.5); p.y -= 11;
  opt(false, "Votre loyer actuel de ______________ $ sera augmenté de ______________ $. (Indiquer le montant de l’augmentation)");
  p.text("OU", M + 24, p.y, 7.5); p.y -= 11;
  opt(false, "Votre loyer actuel de ______________ $ sera augmenté de ________ %. (Indiquer le pourcentage d’augmentation)");
  p.text("OU", M + 24, p.y, 7.5); p.y -= 11;
  opt(false, "Votre loyer du bail qui se termine le ____________ et faisant actuellement l’objet d’une demande de fixation");
  p.text("ou de révision sera augmenté de ________ % du loyer qui sera déterminé par le Tribunal.", M + 24, p.y, 9); p.y -= 10;
  p.text(`(Augmentation : ${money(inc)} $ par mois, soit ${((inc / d.currentRentCents) * 100).toFixed(2).replace(".", ",")} %.)`, M + 24, p.y, 7.5, f, rgb(0.35, 0.35, 0.35)); p.y -= 18;
  p.text("Durée du bail", M + 6, p.y, 9, b); p.y -= 18;
  p.text("Votre bail sera renouvelé du", M + 10, p.y + 2, 9); p.dateBoxes(d.renewalStart, M + 150); p.text("au", M + 260, p.y + 2, 9); p.dateBoxes(d.renewalEnd, M + 280); p.y -= 24;
  p.text("Autre(s) modification(s) (indiquez les changements proposés, p. ex. : garage, chauffage)", M + 6, p.y, 9, b); p.y -= 13;
  p.para(d.otherChanges?.trim() || "Aucune.", { x: M + 10, size: 9.5, font: b, gap: 8 });
  // The notice to the tenant, in a box
  const top = p.y + 8;
  p.y -= 4;
  p.para("Avis au locataire : SI VOUS REFUSEZ la ou les modifications ou SI VOUS DÉMÉNAGEZ à la fin du bail, VOUS DEVEZ RÉPONDRE à cet avis dans le MOIS de sa réception, sinon le bail sera renouvelé aux nouvelles conditions.", { x: M + 8, width: W - 2 * M - 16, size: 9, font: b, gap: 2 });
  p.para("Un modèle de réponse proposé par le Tribunal administratif du logement peut être obtenu sur le site Web du Tribunal (www.tal.gouv.qc.ca), dans ses bureaux ou par la poste. Il est joint à cet avis (dernière page).", { x: M + 8, width: W - 2 * M - 16, size: 8.5, gap: 2 });
  p.page.drawRectangle({ x: M, y: p.y + 4, width: W - 2 * M, height: top - p.y - 4, borderWidth: 0.8, borderColor: rgb(0, 0, 0) });
  p.y -= 14;
  // Landlord
  const half = (W - 2 * M - 20) / 2;
  const yRow = p.y;
  p.field(d.landlordName, "(Nom du locateur ou du mandataire)", M, half); const after = p.y; p.y = yRow;
  p.field(d.landlordAddress, "(Adresse)", M + half + 20, half); p.y = Math.min(after, p.y);
  const yRow2 = p.y;
  p.field(d.landlordPhone, "(No de téléphone)", M, 150); p.y = yRow2;
  p.field("", "(Signature du locateur ou du mandataire)", M + 170, 220); p.y = yRow2;
  p.dateBoxes(d.noticeDate ?? null, M + 410); p.y -= 30;
  p.text("Accusé de réception, si l’avis est remis au(x) locataire(s) en mains propres", M, p.y, 8.5, b); p.y -= 12;
  p.text("J'accuse réception de cet avis, le :", M, p.y, 8.5); p.y -= 20;
  for (let k = 0; k < 2; k++) { const yy = p.y; p.dateBoxes(null, M); p.y = yy; p.field("", "(Nom du locataire en lettres moulées)", M + 110, 200); p.y = yy; p.field("", "(Signature du locataire)", M + 330, 192); }
  p.footer("Établi d’après le modèle du Tribunal administratif du logement TAL-806-E (2026-05)", "(1 de 2 – voir verso)");

  // ---------- page 2: Informations (part of the notice)
  const q = new Writer(doc, f, b);
  q.text("INFORMATIONS", W / 2 - b.widthOfTextAtSize("INFORMATIONS", 12) / 2, q.y, 12, b); q.y -= 22;
  q.para(NOTICE_INFO, { size: 9 });
  q.para(REFUSAL_RULE, { size: 9 });
  q.para(MUST_LEAVE, { size: 9, gap: 10 });
  q.text("Négociation d’une entente", M, q.y, 10, b); q.y -= 14;
  q.para("Pour faciliter la négociation d’une entente sur l’augmentation de loyer, il est possible d’utiliser l’outil de calcul mis à votre disposition dans la section « Bail/Reconduction du bail et fixation de loyer » du site Web du Tribunal administratif du logement (www.tal.gouv.qc.ca).", { size: 9, gap: 10 });
  q.text("Demande de fixation du loyer auprès du Tribunal administratif du logement", M, q.y, 10, b); q.y -= 14;
  q.para("Si le locataire refuse les modifications proposées, telle une augmentation de loyer, le locateur peut, dans le mois de la réception de l’avis de refus, s’adresser au Tribunal administratif du logement pour faire fixer le loyer ou faire statuer sur toute autre modification du bail. Le locataire et le locateur devront alors respecter la décision du Tribunal. Si le locateur ne s’adresse pas au Tribunal dans le mois suivant le refus, le bail est renouvelé au même loyer et aux mêmes autres conditions.", { size: 9 });
  q.para("Les frais liés à la demande du locateur sont à sa charge. Le Tribunal a toutefois la discrétion d’ordonner au locataire de rembourser ces frais, notamment lorsque le Tribunal accorde une augmentation au moins égale à celle demandée par le locateur dans l’avis de modification du bail et que celui-ci avait, avant le dépôt de son recours, permis au locataire d’avoir accès aux données pertinentes afin de prendre une décision éclairée sur l’augmentation. D’autres conditions peuvent s’appliquer selon les circonstances.", { size: 9 });
  q.para("L’avis du locateur et la réponse du locataire doivent être donnés dans les délais indiqués au tableau ci-dessous.", { size: 9, gap: 8 });
  q.text("Les étapes de la modification du bail et les délais d’avis (art. 1942, 1945 et 1947 C.c.Q.)", M, q.y, 9, b); q.y -= 16;
  const cols = [M, M + 105, M + 235, M + 365];
  const row = (cells: string[], font = f) => {
    const start = q.y; let low = q.y;
    cells.forEach((c, i) => { q.y = start; q.para(c, { x: cols[i] + 3, width: (cols[i + 1] ?? W - M) - cols[i] - 6, size: 8, font, gap: 0 }); low = Math.min(low, q.y); });
    q.y = low - 4; q.line(M, W - M, q.y + 6);
  };
  row(["", "1re étape : Avis du locateur", "2e étape : Réponse du locataire", "3e étape : Demande au Tribunal administratif du logement par le locateur"], b);
  row(["Bail de 12 mois ou plus", "Entre 3 et 6 mois avant la fin du bail", "1 mois de la réception de l’avis de modification.", "1 mois de la réception du refus du locataire. Sinon, le bail est reconduit de plein droit aux conditions antérieures."]);
  row(["Bail de moins de 12 mois", "Entre 1 et 2 mois avant la fin du bail", "Si le locataire ne répond pas, il est réputé avoir accepté la modification.", ""]);
  row(["Bail à durée indéterminée", "Entre 1 et 2 mois avant la modification proposée", "", "Des exceptions s’appliquent. Voir la section F de votre bail (art. 1955 C.c.Q.)"]);
  row(["Bail d’une chambre", "Entre 10 et 20 jours avant la fin du bail à durée fixe ou avant la modification proposée si le bail est à durée indéterminée", "", ""]);
  q.footer("Établi d’après le modèle du Tribunal administratif du logement TAL-806-E (2026-05)", "(2 de 2)");

  // ---------- page 3: the TAL's model reply, pre-filled for the tenant
  const r = new Writer(doc, f, b);
  r.text("Réponse du locataire à l’avis d’augmentation de loyer", W / 2 - b.widthOfTextAtSize("Réponse du locataire à l’avis d’augmentation de loyer", 12) / 2, r.y, 12, b); r.y -= 15;
  r.text("et de modification d’une autre condition du bail", W / 2 - b.widthOfTextAtSize("et de modification d’une autre condition du bail", 12) / 2, r.y, 12, b); r.y -= 20;
  r.para("Modèle de réponse proposé par le Tribunal administratif du logement, joint pour votre commodité. Cet avis est donné suivant l’article 1945 du Code civil du Québec. Il doit être transmis au(x) locateur(s) concerné(s). Le locataire devrait conserver une copie et une preuve de réception de l’avis donné.", { size: 8.5, gap: 8 });
  r.text("Avis à :", M, r.y, 10, b); r.y -= 16;
  r.field(d.landlordName, "(Nom du locateur)");
  r.field("", "(Nom du locateur)");
  r.field(d.dwelling, "(Adresse du logement loué)");
  r.para("En réponse à votre avis d’augmentation de loyer et de modification d’une autre condition du bail, je vous informe que (choisir une des trois réponses parmi les suivantes) :", { size: 9.5, font: b, gap: 6 });
  for (const o of ["J'accepte le renouvellement du bail avec ses modifications.", "Je refuse les modifications proposées et je renouvelle mon bail.", "Je ne renouvelle pas mon bail et je quitterai le logement à la fin du bail."]) { r.box(M + 10, r.y, false); r.text(o, M + 24, r.y, 9.5); r.y -= 15; }
  r.y -= 4;
  r.para(REFUSAL_RULE, { size: 8.5 });
  r.para(MUST_LEAVE, { size: 8, gap: 14 });
  for (let k = 0; k < 2; k++) { const yy = r.y; r.dateBoxes(null, M); r.y = yy; r.field(k === 0 ? d.recipient : "", "(Nom du locataire en lettres moulées)", M + 110, 200); r.y = yy; r.field("", "(Signature du locataire)", M + 330, 192); }
  r.y -= 6;
  r.text("Accusé de réception, si l’avis est remis au(x) locateur(s) en mains propres", M, r.y, 8.5, b); r.y -= 12;
  r.text("J'accuse réception de cet avis, le :", M, r.y, 8.5); r.y -= 20;
  for (let k = 0; k < 2; k++) { const yy = r.y; r.dateBoxes(null, M); r.y = yy; r.field("", "(Nom du locateur en lettres moulées)", M + 110, 200); r.y = yy; r.field("", "(Signature du locateur)", M + 330, 192); }
  r.footer("Établi d’après le modèle du Tribunal administratif du logement TAL-810-E (2026-05)", "Réponse du locataire");
  return doc.save();
}
