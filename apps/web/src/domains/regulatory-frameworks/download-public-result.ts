import type { PublicResultResponse } from './types';
import { summarizeResult } from './public-result';

export async function downloadPublicResult(data: PublicResultResponse) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const result = data.result;
  const summary = summarizeResult(data);
  const margin = 48;
  const width = pdf.internal.pageSize.getWidth() - margin * 2;
  const bottom = pdf.internal.pageSize.getHeight() - margin;
  let y = margin;

  function ensureSpace(height: number) {
    if (y + height > bottom) {
      pdf.addPage();
      y = margin;
    }
  }

  function section(title: string, lines: string[]) {
    if (!lines.length) return;
    ensureSpace(44);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(56, 56, 56);
    pdf.text(title, margin, y);
    y += 20;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    for (const paragraph of lines) {
      for (const line of pdf.splitTextToSize(paragraph, width) as string[]) {
        ensureSpace(16);
        pdf.text(line, margin, y);
        y += 16;
      }
      y += 4;
    }
    y += 14;
  }

  pdf.setProperties({ title: 'Neuraldocx EU AI Act checker result' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(212, 12, 46);
  pdf.text('Neuraldocx', margin, y);
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(94, 94, 94);
  pdf.setFontSize(10);
  pdf.text(`Questionnaire ${data.packVersion}  /  ${new Date().toLocaleDateString('en-GB')}`, margin + width, y, { align: 'right' });
  y += 32;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.setTextColor(56, 56, 56);
  pdf.text('EU AI Act checker result', margin, y);
  y += 34;
  section(summary.title, [
    ...summary.roles,
    ...summary.flags,
    ...(result.summary_sentence ? [result.summary_sentence] : []),
    summary.followUp,
  ]);
  section('Reasoning', (result.reasoning_trace ?? []).map(item => item.summary));
  section('Questions for review', [...(result.ambiguity_flags ?? []), ...(result.missing_information ?? [])]);
  section('Evidence to collect', summary.evidence);
  section('Recommended documents', summary.documents);
  section('Obligations to review', (result.obligations ?? []).map(item => item.title ?? item.role ?? ''));
  section('Other frameworks', summary.frameworks);
  section('Legal references', summary.references.map(reference => reference.text));
  section('Human review', ['A qualified reviewer should verify this result. This assessment is preliminary and does not constitute legal advice.']);
  pdf.save(`neuraldocx-audit-check-${data.resultId}.pdf`);
}
