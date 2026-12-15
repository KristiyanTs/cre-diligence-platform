import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import PDFDocument from "pdfkit";
import { seedDocuments, type SeedDocument } from "./seed-documents.ts";

const outputDir = join(import.meta.dirname, "..", "data", "documents");

async function writePdf(doc: SeedDocument): Promise<void> {
  const issuedOn = new Date(`${doc.issuedOn}T00:00:00Z`);
  const pdf = new PDFDocument({
    size: "LETTER",
    margin: 64,
    autoFirstPage: false,
    // A fixed date keeps the output byte-identical between runs.
    info: { Title: doc.title, Author: doc.issuer, CreationDate: issuedOn },
  });
  const file = createWriteStream(join(outputDir, `${doc.docId}.pdf`));
  pdf.pipe(file);

  let pagesAdded = 0;
  pdf.on("pageAdded", () => pagesAdded++);

  doc.pages.forEach((sections, index) => {
    pdf.addPage();
    pdf.font("Helvetica").fontSize(8).fillColor("#666666")
      .text("FICTIONAL SAMPLE DATA. Not a real property, company or agency.");
    pdf.moveDown();
    pdf.font("Helvetica-Bold").fontSize(17).fillColor("#111111").text(doc.title);
    pdf.font("Helvetica").fontSize(10).fillColor("#444444")
      .text(`${doc.issuer}  |  Issued ${doc.issuedOn}  |  ${doc.parcelId ? `Parcel ${doc.parcelId}` : "No single parcel"}  |  Page ${index + 1} of ${doc.pages.length}`);
    pdf.moveDown(1.5);
    for (const section of sections) {
      pdf.fillColor("#111111");
      if (section.heading) {
        pdf.font("Helvetica-Bold").fontSize(12).text(section.heading);
        pdf.moveDown(0.4);
      }
      for (const paragraph of section.paragraphs) {
        pdf.font("Helvetica").fontSize(11).text(paragraph, { lineGap: 3 });
        pdf.moveDown(0.7);
      }
      pdf.moveDown(0.5);
    }
  });

  pdf.end();
  await finished(file);
  if (pagesAdded !== doc.pages.length) {
    throw new Error(`${doc.docId}: text overflowed, expected ${doc.pages.length} pages, got ${pagesAdded}`);
  }
}

mkdirSync(outputDir, { recursive: true });
for (const doc of seedDocuments) await writePdf(doc);
console.log(`Wrote ${seedDocuments.length} PDFs to ${outputDir}`);
