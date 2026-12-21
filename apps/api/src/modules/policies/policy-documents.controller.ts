import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { CustomerAuthGuard } from '../customer-auth/customer-auth.guard';
import { policyDocumentMulterOptions } from './document-upload';
import { UploadPolicyDocumentDto } from './dto/policy-document.dto';
import { PolicyDocumentsService, type DocumentFile } from './policy-documents.service';

/** Sends a private file: never cached, never sniffed into something the browser runs. */
function send(res: Response, file: DocumentFile): StreamableFile {
  res.set({
    'Content-Type': file.contentType,
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return new StreamableFile(file.body);
}

@Controller('admin/policies/:policyId/documents')
@Roles('super_admin', 'approver', 'operations')
export class AdminPolicyDocumentsController {
  constructor(private readonly documents: PolicyDocumentsService) {}

  @Get()
  list(@Param('policyId', ParseUUIDPipe) policyId: string) {
    return this.documents.list(policyId);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', policyDocumentMulterOptions))
  upload(
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadPolicyDocumentDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    if (!file) throw new BadRequestException('A file is required under the "file" field');
    return this.documents.upload(policyId, file, dto.kind, dto.name, admin);
  }

  @Get(':documentId')
  async download(
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.documents.file(policyId, documentId));
  }

  @Delete(':documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.documents.remove(policyId, documentId, admin);
  }
}

@Public()
@UseGuards(CustomerAuthGuard)
@Controller('customer/policies/:policyId/documents')
export class CustomerPolicyDocumentsController {
  constructor(private readonly documents: PolicyDocumentsService) {}

  @Get(':documentId')
  async download(
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.documents.file(policyId, documentId, request.customer!.id));
  }
}
