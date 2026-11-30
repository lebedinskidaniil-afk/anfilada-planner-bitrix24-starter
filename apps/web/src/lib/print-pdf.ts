import { readFileSync } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const FONT_DIR = path.join(process.cwd(), 'src', 'assets', 'fonts');

export function createPlannerPdf(options: PDFKit.PDFDocumentOptions) {
  const doc = new PDFDocument({ size: 'A4', ...options });
  doc.registerFont('sans', readFileSync(path.join(FONT_DIR, 'IBMPlexSans-Regular.woff')));
  doc.registerFont('bold', readFileSync(path.join(FONT_DIR, 'IBMPlexSans-Bold.woff')));
  doc.registerFont('mono', readFileSync(path.join(FONT_DIR, 'IBMPlexMono-Bold.ttf')));

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  return {
    doc,
    finish: () => {
      doc.end();
      return result;
    },
  };
}

export function pdfAttachment(pdf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
}
