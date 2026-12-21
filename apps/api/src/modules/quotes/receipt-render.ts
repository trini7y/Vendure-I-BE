import { A4, MARGIN, renderPdf, wrap, type PdfRow } from '../../common/pdf/simple-pdf';
import type { BillingDocument } from './billing.service';


const money = (minor: number) => `NGN ${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (d: Date | string | null) =>
  d
    ? new Date(d).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })
    : '';

const LINE_STATUS: Record<string, string> = {
  issued: 'Policy issued',
  active: 'Access ready',
  declined: 'Not completed',
  refunded: 'Not completed, refunding',
  cancelled: 'Cancelled',
  pending: 'Awaiting payment',
  fulfilment_failed: 'With us, being sent to the insurer',
};

function lineDetail(l: BillingDocument['lines'][number]) {
  return [
    l.summary !== l.productTitle ? l.summary : null,
    l.months ? `${l.months} months` : null,
    l.payPlan && l.payPlan !== 'once' ? `instalment 1 of ${l.instalmentCount} on a premium of ${money(l.premiumMinor)}` : null,
    l.policyNumber ? `policy ${l.policyNumber}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Two columns of lines side by side, as rows. */
function pair(left: { text: string; bold?: boolean }[], right: { text: string }[]): PdfRow[] {
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => ({
    runs: [
      ...(left[i] ? [{ text: left[i].text, x: MARGIN, size: 10, font: left[i].bold ? ('bold' as const) : ('regular' as const) }] : []),
      ...(right[i] ? [{ text: right[i].text, x: 320, size: 10 }] : []),
    ],
    height: 14.5,
  }));
}

/** The receipt as an A4 PDF, laid out like the one on the website. */
export function receiptPdf(doc: BillingDocument, brand: string): Buffer {
  const right = A4.width - MARGIN;
  const itemWidth = 300;
  const rows: PdfRow[] = [
    {
      runs: [
        { text: brand, x: MARGIN, size: 14, font: 'bold' },
        { text: doc.kind === 'receipt' ? 'Receipt' : 'Invoice', x: right, size: 18, font: 'bold', align: 'right' },
      ],
    },
    { runs: [{ text: doc.number, x: right, size: 10, font: 'mono', align: 'right' }] },
    { space: 14 },
    { runs: [{ text: 'Amount paid', x: MARGIN, size: 9, grey: 0.4 }] },
    {
      runs: [
        { text: money(doc.paidMinor), x: MARGIN, size: 16, font: 'bold' },
        { text: `Paid ${when(doc.payment?.paidAt ?? doc.issuedAt)}`, x: right, size: 10, align: 'right' },
      ],
    },
    { space: 10 },
    {
      runs: [
        { text: 'PAID BY', x: MARGIN, size: 8, font: 'bold', grey: 0.4 },
        { text: 'REFERENCES', x: 320, size: 8, font: 'bold', grey: 0.4 },
      ],
    },
    ...pair(
      [
        { text: doc.billedTo.name ?? doc.billedTo.email, bold: true },
        ...(doc.billedTo.organisation ? [{ text: doc.billedTo.organisation }] : []),
        ...(doc.billedTo.name ? [{ text: doc.billedTo.email }] : []),
      ],
      [
        { text: `Order ${doc.orderReference}` },
        ...(doc.payment ? [{ text: `Payment ${doc.payment.providerReference ?? doc.payment.reference}` }] : []),
        { text: `Issued ${when(doc.issuedAt)}` },
      ],
    ),
    { space: 14 },
    {
      runs: [
        { text: 'ITEM', x: MARGIN, size: 8, font: 'bold', grey: 0.4 },
        { text: 'INSURER AND STATUS', x: 370, size: 8, font: 'bold', grey: 0.4 },
        { text: 'AMOUNT', x: right, size: 8, font: 'bold', grey: 0.4, align: 'right' },
      ],
    },
    { rule: true },
  ];

  for (const l of doc.lines) {
    rows.push({
      runs: [
        { text: l.productTitle, x: MARGIN, size: 10, font: 'bold' },
        { text: l.insurer ?? 'Verdure Trace', x: 370, size: 10 },
        { text: money(l.amountMinor), x: right, size: 10, font: 'mono', align: 'right' },
      ],
    });
    const detail = wrap(lineDetail(l), itemWidth, 9);
    const status = LINE_STATUS[l.status] ?? 'Awaiting insurer confirmation';
    detail.forEach((text, i) =>
      rows.push({ runs: [{ text, x: MARGIN, size: 9, grey: 0.35 }, ...(i === 0 ? [{ text: status, x: 370, size: 9, grey: 0.35 }] : [])] }),
    );
    if (!detail[0]) rows.push({ runs: [{ text: status, x: 370, size: 9, grey: 0.35 }] });
    rows.push({ rule: true });
  }

  rows.push({
    runs: [
      { text: 'Total paid', x: MARGIN, size: 11, font: 'bold' },
      { text: money(doc.paidMinor), x: right, size: 12, font: 'bold', align: 'right' },
    ],
  });
  for (const r of doc.refunds) {
    rows.push({
      runs: [
        { text: `Refund for ${r.productTitle}`, x: MARGIN, size: 9, grey: 0.35 },
        { text: `- ${money(r.amountMinor)}`, x: right, size: 9, font: 'mono', grey: 0.35, align: 'right' },
      ],
    });
  }

  rows.push({ space: 18 });
  for (const note of [
    'This receipt confirms your payment. It is not a policy document: each policy and its schedule come from the insurer named on it.',
    `${brand} collects premiums on behalf of the insurers above as their distribution and service partner.`,
    ...(doc.refunds.length ? ['A refund goes back to the account you paid from, usually within 5 working days.'] : []),
  ]) {
    for (const text of wrap(note, A4.width - 2 * MARGIN, 9)) rows.push({ runs: [{ text, x: MARGIN, size: 9, grey: 0.35 }] });
    rows.push({ space: 4 });
  }

  return renderPdf(rows, { title: `Receipt ${doc.number}` });
}

/** The receipt in the email itself, for mail clients that do not open attachments. */
export function receiptText(doc: BillingDocument): string {
  return [
    `Receipt ${doc.number}`,
    `Order ${doc.orderReference}`,
    doc.payment ? `Payment ${doc.payment.providerReference ?? doc.payment.reference}, ${when(doc.payment.paidAt ?? doc.issuedAt)}` : null,
    '',
    ...doc.lines.map((l) => `- ${l.productTitle}${l.insurer ? ` (${l.insurer})` : ''}: ${money(l.amountMinor)}`),
    '',
    `Total paid: ${money(doc.paidMinor)}`,
    ...doc.refunds.map((r) => `Refund for ${r.productTitle}: -${money(r.amountMinor)}`),
  ]
    .filter((l) => l !== null)
    .join('\n');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The payment email as HTML: a plain table layout with inline styles, as mail clients need. Every value from the
 * order is escaped.
 */
export function receiptHtml(doc: BillingDocument, opts: { brand: string; greeting: string; next: string; link: string }): string {
  const cell = 'padding:10px 0;border-bottom:1px solid #e3e7eb;vertical-align:top;';
  const rows = doc.lines
    .map(
      (l) => `<tr>
<td style="${cell}"><strong>${esc(l.productTitle)}</strong><br><span style="color:#4a5560;font-size:13px;">${esc(lineDetail(l))}</span></td>
<td style="${cell}padding-left:12px;">${esc(l.insurer ?? 'Verdure Trace')}<br><span style="color:#4a5560;font-size:13px;">${esc(LINE_STATUS[l.status] ?? 'Awaiting insurer confirmation')}</span></td>
<td style="${cell}padding-left:12px;text-align:right;white-space:nowrap;">${esc(money(l.amountMinor))}</td>
</tr>`,
    )
    .join('');
  const refunds = doc.refunds
    .map(
      (r) =>
        `<tr><td colspan="2" style="padding:4px 0;color:#4a5560;font-size:13px;">Refund for ${esc(r.productTitle)}</td><td style="padding:4px 0;color:#4a5560;font-size:13px;text-align:right;">- ${esc(money(r.amountMinor))}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt ${esc(doc.number)}</title></head>
<body style="margin:0;padding:0;background:#f4f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#101418;">
<tr><td style="padding:28px 28px 8px;">
<p style="margin:0 0 4px;font-weight:bold;font-size:16px;">${esc(opts.brand)}</p>
<p style="margin:0;color:#4a5560;font-size:13px;">Receipt ${esc(doc.number)}</p>
</td></tr>
<tr><td style="padding:16px 28px 0;">
<p style="margin:0 0 12px;">${esc(opts.greeting)}</p>
<p style="margin:0 0 16px;">We have received your payment. Your receipt is below and attached as a PDF.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;border-radius:6px;"><tr>
<td style="padding:14px 16px;"><span style="color:#4a5560;font-size:13px;">Amount paid</span><br><strong style="font-size:22px;">${esc(money(doc.paidMinor))}</strong></td>
<td style="padding:14px 16px;text-align:right;color:#4a5560;font-size:13px;">Order ${esc(doc.orderReference)}${doc.payment ? `<br>Payment ${esc(doc.payment.providerReference ?? doc.payment.reference)}` : ''}<br>${esc(when(doc.payment?.paidAt ?? doc.issuedAt))}</td>
</tr></table>
</td></tr>
<tr><td style="padding:16px 28px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows}
<tr><td colspan="2" style="padding:12px 0 4px;font-weight:bold;">Total paid</td><td style="padding:12px 0 4px;font-weight:bold;text-align:right;white-space:nowrap;">${esc(money(doc.paidMinor))}</td></tr>
${refunds}
</table>
</td></tr>
<tr><td style="padding:20px 28px 0;">
<p style="margin:0 0 16px;">${esc(opts.next)}</p>
<p style="margin:0 0 24px;"><a href="${esc(opts.link)}" style="display:inline-block;background:#101418;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 18px;border-radius:6px;">See your receipt and order</a></p>
</td></tr>
<tr><td style="padding:16px 28px 28px;border-top:1px solid #e3e7eb;color:#4a5560;font-size:12px;">
This receipt confirms your payment. It is not a policy document: each policy and its schedule come from the insurer named on it. ${esc(opts.brand)} collects premiums on behalf of the insurers above as their distribution and service partner.
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}
