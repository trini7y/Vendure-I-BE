import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedAdmin } from '../auth/auth.types';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
import { productImageMulterOptions, sniffImageType } from './image-upload';

@Controller('admin/products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: QueryProductsDto) {
    return this.products.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.findById(id);
  }

  @Post()
  @Roles('super_admin', 'approver', 'operations')
  create(@Body() dto: CreateProductDto, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.create(dto, admin);
  }

  @Patch(':id')
  @Roles('super_admin', 'approver', 'operations')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    return this.products.update(id, dto, admin);
  }

  @Post(':id/publish')
  @Roles('super_admin', 'approver')
  publish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.publish(id, admin);
  }

  @Post(':id/unpublish')
  @Roles('super_admin', 'approver')
  unpublish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.unpublish(id, admin);
  }

  @Post(':id/restore')
  @Roles('super_admin', 'approver', 'operations')
  restore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.restore(id, admin);
  }

  @Delete(':id')
  @Roles('super_admin', 'approver', 'operations')
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.archive(id, admin);
  }

  @Post(':id/image')
  @Roles('super_admin', 'approver', 'operations')
  @UseInterceptors(FileInterceptor('image', productImageMulterOptions))
  uploadImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() admin: AuthenticatedAdmin,
  ) {
    if (!file) {
      throw new BadRequestException('An image file is required under the "image" field');
    }

    const sniffed = sniffImageType(file.buffer);

    if (!sniffed) {
      throw new BadRequestException('That file is not a JPEG, PNG or WebP image');
    }

    return this.products.setImage(
      id,
      { buffer: file.buffer, mimetype: sniffed, originalname: file.originalname },
      admin,
    );
  }

  @Delete(':id/image')
  @Roles('super_admin', 'approver', 'operations')
  removeImage(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: AuthenticatedAdmin) {
    return this.products.removeImage(id, admin);
  }
}
