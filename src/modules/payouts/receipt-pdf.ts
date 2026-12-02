import PDFDocument from 'pdfkit';

export interface PayoutReceiptData {
  receiptNumber: string;
  version: number;
  platformName: string;
  groupName: string;
  roundName: string;
  beneficiaryName: string;
  organiserName: string;
  amount: string;
  currency: string;
  sentAt: Date | null;
  paymentReference: string | null;
  paymentMethod: string | null;
  confirmationStatus: string;
  confirmationMethod: string | null;
  confirmationTimestamp: Date | null;
  disputeStatus: string | null;
}

const DISCLAIMER =
  'This receipt records that the group organiser reported this payout as sent. ' +
  'It is not independent proof of bank settlement.';

function fmtAmount(currency: string, amount: string): string {
  const n = Number(amount);
  const formatted = n.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'NGN' ? `NGN ${formatted}` : `${currency} ${formatted}`;
}

function fmtDate(d: Date | null): string {
  if (!d) return '—';
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} UTC`;
}

export function buildPayoutReceiptPdf(data: PayoutReceiptData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 50 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(20).font('Helvetica-Bold').text('Adashi Payout Receipt', { align: 'center' });
      doc.moveDown(0.3);
      doc.fontSize(10).font('Helvetica').fillColor('#555555')
        .text(data.receiptNumber, { align: 'center' })
        .text(`Version ${data.version}`, { align: 'center' });
      doc.moveDown(1);
      doc.fillColor('#000000');

      const rows: Array<[string, string]> = [
        ['Platform', data.platformName],
        ['Group', data.groupName],
        ['Round', data.roundName],
        ['Beneficiary', data.beneficiaryName],
        ['Organiser (recorded by)', data.organiserName],
        ['Amount', fmtAmount(data.currency, data.amount)],
        ['Payout sent (organiser-recorded)', fmtDate(data.sentAt)],
        ['Payment reference', data.paymentReference ?? '—'],
        ['Payment method', data.paymentMethod ?? '—'],
        ['Confirmation status', data.confirmationStatus],
        ['Confirmation method', data.confirmationMethod ?? '—'],
        ['Confirmation timestamp', fmtDate(data.confirmationTimestamp)],
        ['Dispute status', data.disputeStatus ?? 'None'],
      ];

      doc.fontSize(11).font('Helvetica-Bold').text('Payout details', { underline: true });
      doc.moveDown(0.4);
      for (const [label, value] of rows) {
        doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
        doc.font('Helvetica').text(value);
        doc.moveDown(0.15);
      }

      doc.moveDown(1);
      doc.roundedRect(50, doc.y, doc.page.width - 100, 60, 4).stroke('#cccccc');
      doc.fontSize(9).font('Helvetica-Oblique').fillColor('#444444')
        .text(DISCLAIMER, 60, doc.y + 10, { width: doc.page.width - 120 });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
