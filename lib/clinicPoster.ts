// A4 QR poster for the waiting room (pdf-lib, standard fonts, no browser). The booking page's QR code, the clinic name and three short steps.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import QRCode from "qrcode";

export interface PosterInput { clinicName: string; bookingUrl: string; logo?: { bytes: Uint8Array; type: "png" | "jpg" } | null }

/** Standard fonts only cover Latin text: anything else would make pdf-lib throw, so it is replaced by "?". */
export function pdfSafe(font: PDFFont, text: string): string {
  const ok = new Set(font.getCharacterSet());
  return Array.from(text).map((c) => (ok.has(c.codePointAt(0)!) ? c : "?")).join("");
}

function fit(font: PDFFont, text: string, max: number, start: number): number {
  let size = start;
  while (size > 10 && font.widthOfTextAtSize(text, size) > max) size -= 1;
  return size;
}

export async function buildPoster(input: PosterInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.043, 0.145, 0.271);
  const muted = rgb(0.29, 0.365, 0.459);
  const W = page.getWidth();
  const centre = (text: string, y: number, font: PDFFont, size: number, color = ink) => {
    const t = pdfSafe(font, text);
    page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color });
  };

  page.drawRectangle({ x: 0, y: 0, width: W, height: page.getHeight(), color: rgb(0.914, 0.949, 0.961) });
  let top = 780;
  if (input.logo) {
    try {
      const img = input.logo.type === "png" ? await pdf.embedPng(input.logo.bytes) : await pdf.embedJpg(input.logo.bytes);
      const s = Math.min(90 / img.height, 220 / img.width, 1);
      page.drawImage(img, { x: (W - img.width * s) / 2, y: top - img.height * s, width: img.width * s, height: img.height * s });
      top -= img.height * s + 20;
    } catch { /* a logo that cannot be read is left out */ }
  }
  const name = pdfSafe(bold, input.clinicName.trim() || "Our clinic");
  centre(name, top - 30, bold, fit(bold, name, W - 90, 34));
  centre("Book your token on your phone", top - 70, reg, 20, muted);

  const png = await QRCode.toBuffer(input.bookingUrl, { type: "png", errorCorrectionLevel: "M", margin: 1, width: 640 });
  const qr = await pdf.embedPng(png);
  const size = 300;
  page.drawRectangle({ x: (W - size) / 2 - 16, y: top - 120 - size - 16, width: size + 32, height: size + 32, color: rgb(1, 1, 1), borderColor: rgb(0.62, 0.86, 0.84), borderWidth: 2 });
  page.drawImage(qr, { x: (W - size) / 2, y: top - 120 - size, width: size, height: size });

  let y = top - 120 - size - 70;
  centre("Scan with your phone camera", y, bold, 22);
  y -= 44;
  for (const [n, line] of ["Open the link and choose your doctor and day.", "Get your token number and the time to arrive.", "Follow the queue live and come when it is your turn."].entries()) {
    centre(`${n + 1}.  ${line}`, y, reg, 16, muted);
    y -= 28;
  }
  const url = pdfSafe(reg, input.bookingUrl);
  centre(url, 64, reg, fit(reg, url, W - 90, 14), muted);
  centre("Powered by Calvy", 40, reg, 10, muted);
  return pdf.save();
}
