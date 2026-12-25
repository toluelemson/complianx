import {
  Inject,
  Injectable,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { DocumentFileFormat } from '@complianx/contracts/ai-systems';
import { PdfService } from '../../../../platform/pdf/pdf.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../../../platform/files/file-storage.port';
import { renderDocx } from '../../infrastructure/rendering/docx-report-renderer';
import { ReportCompositionService } from './report-composition.service';
import type { DocumentPublication } from './document-publication';

const BUCKET = 'documents';

export type RenderedDocumentFile = {
  format: DocumentFileFormat;
  storageKey: string;
  checksum: string;
  byteSize: number;
};

@Injectable()
export class DocumentFormatsService {
  private readonly logger = new Logger(DocumentFormatsService.name);

  constructor(
    private readonly pdf: PdfService,
    private readonly composition: ReportCompositionService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  async render(id: string, publication: DocumentPublication) {
    const renderers: Array<{
      format: DocumentFileFormat;
      write: (key: string) => Promise<Uint8Array>;
    }> = [
      {
        format: 'pdf',
        write: (key) =>
          this.pdf.htmlToPdf(
            this.composition.renderHtml(
              publication.cover.title,
              publication.markdown,
              { cover: publication.cover },
            ),
            this.storage.resolve(BUCKET, key),
            { pageNumbers: true },
          ),
      },
      {
        format: 'docx',
        write: async (key) => {
          const bytes = await renderDocx(publication);
          await this.storage.write(BUCKET, key, bytes, { exclusive: true });
          return bytes;
        },
      },
    ];
    await this.storage.ensure(BUCKET);
    const completed: RenderedDocumentFile[] = [];
    for (const renderer of renderers) {
      const storageKey = `${id}.${renderer.format}`;
      try {
        const bytes = await renderer.write(storageKey);
        if (bytes.byteLength > 32 * 1024 * 1024)
          throw new PayloadTooLargeException(
            'The rendered document exceeds the export limit.',
          );
        completed.push({
          format: renderer.format,
          storageKey,
          checksum: createHash('sha256').update(bytes).digest('hex'),
          byteSize: bytes.byteLength,
        });
      } catch (error) {
        const uncommitted = completed.map((file) => file.storageKey);
        if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST')
          uncommitted.push(storageKey);
        await this.discard(uncommitted);
        throw error;
      }
    }
    return completed;
  }

  async filesMatch(files: RenderedDocumentFile[]) {
    for (const file of files) {
      if (!this.storage.exists(BUCKET, file.storageKey)) return false;
      const hash = createHash('sha256');
      let size = 0;
      try {
        for await (const chunk of this.storage.createReadStream(
          BUCKET,
          file.storageKey,
        )) {
          const bytes = chunk as Buffer;
          size += bytes.length;
          if (size > file.byteSize) return false;
          hash.update(bytes);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
        throw error;
      }
      if (size !== file.byteSize || hash.digest('hex') !== file.checksum)
        return false;
    }
    return (
      files.some(({ format }) => format === 'pdf') &&
      files.some(({ format }) => format === 'docx')
    );
  }

  async discard(keys: string[]) {
    await Promise.all(
      keys.map((key) =>
        this.storage.remove(BUCKET, key).catch(() => {
          this.logger.error('Could not remove an uncommitted document file.');
        }),
      ),
    );
  }
}
