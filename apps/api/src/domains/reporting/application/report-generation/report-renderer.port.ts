import type { DocumentCover } from './document-publication';

export const REPORT_RENDERER = Symbol('REPORT_RENDERER');

export interface ReportRenderer {
  renderHtml(
    title: string,
    markdown: string,
    options?: { cover?: DocumentCover },
  ): string;
}
