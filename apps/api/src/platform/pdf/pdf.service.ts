import { Injectable, PayloadTooLargeException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { mkdir, writeFile } from 'fs/promises';
import { dirname } from 'path';

const RENDER_TIMEOUT_MS = 30_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;

@Injectable()
export class PdfService {
  async htmlToPdf(
    html: string,
    filePath: string,
    options?: { pageNumbers?: boolean },
  ) {
    if (Buffer.byteLength(html) > MAX_HTML_BYTES)
      throw new PayloadTooLargeException(
        'The document is too large to render.',
      );
    await mkdir(dirname(filePath), { recursive: true });
    const browser = await puppeteer.launch({
      headless: true,
      timeout: RENDER_TIMEOUT_MS,
      protocolTimeout: RENDER_TIMEOUT_MS,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-background-networking',
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setJavaScriptEnabled(false);
      await page.setOfflineMode(true);
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        if (!request.isInterceptResolutionHandled())
          void request.abort().catch(() => undefined);
      });
      await page.setContent(html, {
        waitUntil: 'domcontentloaded',
        timeout: RENDER_TIMEOUT_MS,
      });
      const buffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: options?.pageNumbers ?? false,
        headerTemplate: '<span></span>',
        footerTemplate:
          '<div style="width:100%;text-align:right;margin-right:48px;color:#475569;font:12px sans-serif">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
        timeout: RENDER_TIMEOUT_MS,
        margin: {
          top: '1in',
          right: '1in',
          bottom: '1in',
          left: '1in',
        },
      });
      await writeFile(filePath, buffer, { flag: 'wx' });
      return buffer;
    } finally {
      await browser.close();
    }
  }
}
