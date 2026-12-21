import { renderPdf, toWinAnsi, wrap } from './simple-pdf';
import { receiptHtml, receiptPdf } from '../../modules/quotes/receipt-render';
import type { BillingDocument } from '../../modules/quotes/billing.service';

/** Checks the cross-reference table points at each object, as a PDF reader would. */
function assertValidPdf(pdf: Buffer) {
  const text = pdf.toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  const startxref = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  entries.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index! + m[0].length;
    expect(text.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe('\nendstream');
  }
}

const doc: BillingDocument = {
  kind: 'receipt',
  number: 'RCT-2026-000123',
  issuedAt: new Date('2026-12-21T09:30:00Z'),
  orderReference: 'ORD-20261221-ABCD2345',
  orderStatus: 'paid',
  currency: 'NGN',
  billedTo: { name: 'Ada Obi (Lagos)', organisation: null, email: 'ada@example.ng', phone: null },
  payment: { reference: 'TXN-1', providerReference: 'PSK_88', provider: 'mock', paidAt: new Date('2026-12-21T09:30:00Z') },
  lines: [
    {
      productTitle: 'Term Life',
      insurer: 'Leadway',
      summary: 'NGN 1,000,000 term life · 1 year — for Chiamaka’s family \\ beneficiary',
      months: 12,
      payPlan: 'once',
      instalmentCount: 1,
      instalmentMinor: 1_000_000,
      premiumMinor: 1_000_000,
      amountMinor: 1_000_000,
      status: 'awaiting_insurer',
      policyNumber: null,
    },
  ],
  totalMinor: 1_000_000,
  paidMinor: 1_000_000,
  dueMinor: 0,
  refunds: [],
};

describe('simple PDF', () => {
  it('writes a well-formed PDF whose offsets and stream lengths are right', () => {
    assertValidPdf(renderPdf([{ runs: [{ text: 'Hello (world) \\ ok', x: 50 }] }, { rule: true }], { title: 'Test' }));
  });

  it('breaks onto new pages when the rows run past the bottom margin', () => {
    const pdf = renderPdf(Array.from({ length: 120 }, (_, i) => ({ runs: [{ text: `Row ${i}`, x: 50 }] })));
    assertValidPdf(pdf);
    expect(/\/Count (\d+)/.exec(pdf.toString('latin1'))![1]).toBe('3');
  });

  it('maps punctuation to WinAnsi and wraps at spaces', () => {
    expect(toWinAnsi('Chiamaka’s — ₦5 ✓')).toBe("Chiamaka's - NGN 5 ?");
    expect(wrap('one two three four five', 60, 10)).toEqual(['one two', 'three four', 'five']);
  });

  it('renders a receipt with its number, order, items and total', () => {
    const pdf = receiptPdf(doc, 'Verdure Partnering Insurtech');
    assertValidPdf(pdf);
    const text = pdf.toString('latin1');
    for (const s of ['RCT-2026-000123', 'ORD-20261221-ABCD2345', 'Term Life', 'Leadway', 'NGN 10,000.00', 'Ada Obi \\(Lagos\\)']) {
      expect(text).toContain(s);
    }
  });

  it('renders the receipt email as HTML with every order value escaped', () => {
    const html = receiptHtml(
      { ...doc, billedTo: { ...doc.billedTo, name: '<script>x</script>' }, lines: [{ ...doc.lines[0], productTitle: 'Life & <b>more</b>' }] },
      { brand: 'Acme "Cover"', greeting: 'Hello <img src=x>,', next: 'Next.', link: 'https://vpi.example.com/dashboard/orders/ORD-1/receipt' },
    );
    expect(html).toContain('Life &amp; &lt;b&gt;more&lt;/b&gt;');
    expect(html).toContain('Hello &lt;img src=x&gt;,');
    expect(html).toContain('Acme &quot;Cover&quot;');
    expect(html).not.toMatch(/<script|<img|<b>more/);
    expect(html).toContain('href="https://vpi.example.com/dashboard/orders/ORD-1/receipt"');
    expect(html).toContain('RCT-2026-000123');
  });
});
