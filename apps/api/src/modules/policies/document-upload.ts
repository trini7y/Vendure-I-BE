import { BadRequestException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

const ACCEPTED = ['application/pdf', 'image/png', 'image/jpeg'];

export const policyDocumentMulterOptions: MulterOptions = {
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!ACCEPTED.includes(file.mimetype)) {
      callback(new BadRequestException('Upload the document as a PDF, PNG or JPEG file'), false);
      return;
    }
    callback(null, true);
  },
};

/** The file's real type from its first bytes: what the browser said it was is not trusted. */
export function sniffDocumentType(buffer: Buffer): { contentType: string; extension: string } | null {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { contentType: 'application/pdf', extension: 'pdf' };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  return null;
}
