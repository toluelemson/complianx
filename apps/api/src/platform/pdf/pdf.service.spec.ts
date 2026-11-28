import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as puppeteer from 'puppeteer';
import { PdfService } from './pdf.service';

jest.mock('puppeteer');

describe('PdfService', () => {
  it('sets an offline, script-free browser and aborts resource requests before setting content', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'document-pdf-fixture-'));
    const file = join(temp, 'fixture.pdf');
    const abort = jest.fn().mockResolvedValue(undefined);
    const html = '<html><body>Fictional report</body></html>';
    const page = {
      setJavaScriptEnabled: jest.fn(),
      setOfflineMode: jest.fn(),
      setRequestInterception: jest.fn(),
      on: jest.fn((_name, handler: (request: object) => void) =>
        handler({ abort, isInterceptResolutionHandled: () => false }),
      ),
      setContent: jest.fn(),
      pdf: jest.fn().mockResolvedValue(Buffer.from('%PDF-fixture')),
    };
    const browser = {
      newPage: jest.fn().mockResolvedValue(page),
      close: jest.fn(),
    };
    jest.mocked(puppeteer.launch).mockResolvedValue(browser as never);
    try {
      await new PdfService().htmlToPdf(html, file);
      expect(page.setJavaScriptEnabled).toHaveBeenCalledWith(false);
      expect(page.setOfflineMode).toHaveBeenCalledWith(true);
      expect(page.setRequestInterception).toHaveBeenCalledWith(true);
      expect(abort).toHaveBeenCalledTimes(1);
      expect(page.on.mock.invocationCallOrder[0]).toBeLessThan(
        page.setContent.mock.invocationCallOrder[0],
      );
      expect(page.pdf).toHaveBeenCalledWith(
        expect.objectContaining({ timeout: 30_000 }),
      );
      expect(await readFile(file, 'utf8')).toBe('%PDF-fixture');
      expect(browser.close).toHaveBeenCalled();
    } finally {
      await rm(temp, { recursive: true });
    }
  });

  it('rejects oversized HTML before launching Chromium', async () => {
    jest.mocked(puppeteer.launch).mockClear();
    await expect(
      new PdfService().htmlToPdf('a'.repeat(2 * 1024 * 1024 + 1), '/unused'),
    ).rejects.toMatchObject({ status: 413 });
    expect(puppeteer.launch).not.toHaveBeenCalled();
  });
});
