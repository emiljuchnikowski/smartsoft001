import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { Parser } from 'json2csv';
import * as _ from 'lodash';
import moment from 'moment-timezone';
import * as XLSX from 'xlsx';

import type { CreateManyMode } from '@smartsoft001/crud-domain';
import { CrudService } from '@smartsoft001/crud-shell-app-services';
import { IEntity } from '@smartsoft001/domain-core';
import { SharedConfig, User } from '@smartsoft001/nestjs';
import type { IUser } from '@smartsoft001/users';
import { GuidService } from '@smartsoft001/utils';

import { Readable } from 'stream';

import {
  DEFAULT_MAX_EXPORT_LIMIT,
  DEFAULT_MAX_QUERY_LIMIT,
} from '../../crud-query.config';
import type { ICrudQueryConfig } from '../../crud-query.config';
import {
  AuthJwtGuard,
  AuthOrAnonymousJwtGuard,
} from '../../guards/auth/auth.guard';
import { readAttachmentRange } from './attachment-range';
import { parseHttpQuery } from './http-query';
import { IQ2mResult } from './query-to-mongo';
import { readAttachment } from './read-attachment';

@Controller('')
export class CrudController<T extends IEntity<string>> {
  constructor(
    protected readonly service: CrudService<T>,
    @Optional()
    @Inject(SharedConfig)
    protected readonly queryConfig?: ICrudQueryConfig,
  ) {}

  static getLink(req: Request): string {
    return req.protocol + '://' + req.headers.host + req.url;
  }

  @UseGuards(AuthJwtGuard)
  @Post()
  @HttpCode(200)
  async create(
    @Body() data: T,
    @User() user: IUser,
    @Res() res: Response,
  ): Promise<Response> {
    const id = await this.service.create(data, user);
    res.set('Location', CrudController.getLink(res.req) + '/' + id);
    return res.send({
      id,
    });
  }

  @UseGuards(AuthJwtGuard)
  @Post('bulk')
  async createMany(
    @Body() data: T[],
    @User() user: IUser,
    @Res() res: Response,
    @Query('mode') mode: CreateManyMode,
  ): Promise<Response> {
    const result = await this.service.createMany(data, user, { mode });
    return res.send(result);
  }

  @UseGuards(AuthOrAnonymousJwtGuard)
  @Get(':id')
  async readById(
    @Param() params: { id: string },
    @User() user: IUser,
  ): Promise<T> {
    const result = await this.service.readById(params.id, user);

    if (!result) {
      throw new NotFoundException('Invalid id');
    }

    return result;
  }

  @UseGuards(AuthOrAnonymousJwtGuard)
  @Get()
  async read(
    @User() user: IUser,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const contentType = req.headers['content-type'];
    const isExport =
      contentType === 'text/csv' ||
      contentType ===
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const object = this.getQueryObject(req.query, isExport);

    const { data, totalCount } = await this.service.read(
      object.criteria,
      {
        ...object.options,
        allowDiskUse: isExport,
      },
      user,
    );

    if (isExport) {
      // An export without an explicit page must contain every matching row.
      if (
        !req.query['limit'] &&
        (object.options.skip ?? 0) + data.length < totalCount
      ) {
        throw new BadRequestException(
          `The export matches ${totalCount} rows, more than maxExportLimit ` +
            `(${object.options.limit}); narrow the filters or page with limit and offset`,
        );
      }

      res.set({
        'Content-Type': contentType,
        'X-Total-Count': String(totalCount),
      });
      res.send(
        contentType === 'text/csv'
          ? this.parseToCsv(data)
          : this.parseToXlsx(data),
      );
      return;
    }

    res.send({
      data,
      totalCount,
      links: object.links(
        CrudController.getLink(req).split('?')[0],
        totalCount,
      ),
    });
  }

  @UseGuards(AuthJwtGuard)
  @Put(':id')
  async update(
    @Param() params: { id: string },
    @Body() data: T,
    @User() user: IUser,
  ): Promise<void> {
    await this.service.update(params.id, data, user);
  }

  @UseGuards(AuthJwtGuard)
  @Patch(':id')
  async updatePartial(
    @Param() params: { id: string },
    @Body() data: Partial<T>,
    @User() user: IUser,
  ): Promise<void> {
    await this.service.updatePartial(params.id, data, user);
  }

  @UseGuards(AuthJwtGuard)
  @Delete(':id')
  async delete(
    @Param() params: { id: string },
    @User() user: IUser,
  ): Promise<void> {
    await this.service.delete(params.id, user);
  }

  @UseGuards(AuthJwtGuard)
  @Post('attachments')
  async uploadAttachment(
    @Req() request: Request,
    @Res() response: Response,
    @User() user?: IUser,
  ): Promise<void> {
    const id = GuidService.create();
    await this.service.authorizeAttachment('create', id, user);
    const file = await readAttachment(
      request,
      this.service.getAttachmentLimits(),
    );
    await this.service.uploadAttachment({
      id,
      stream: Readable.from(file.data),
      fileName: file.fileName,
      encoding: file.encoding,
      mimeType: file.mimeType,
    });
    response.set('Location', CrudController.getLink(request) + '/' + id);
    response.json({
      id,
      fileName: file.fileName,
      contentType: file.mimeType,
      length: file.data.length,
    });
  }

  @UseGuards(AuthOrAnonymousJwtGuard)
  @Get('attachments/:id')
  async downloadAttachment(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
    @User() user?: IUser,
  ) {
    await this.service.authorizeAttachment('read', id, user);
    const fileInfo = await this.service.getAttachmentInfo(id);

    if (!fileInfo) {
      throw new NotFoundException('Invalid id');
    }

    const range = readAttachmentRange(request.headers.range, fileInfo.length);

    if (range === 'unsatisfiable') {
      response.set({ 'Content-Range': `bytes */${fileInfo.length}` });
      throw new HttpException(
        'Requested range not satisfiable',
        HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
      );
    }

    const readstream = range
      ? await this.service.getAttachmentStream(id, range)
      : await this.service.getAttachmentStream(id);

    // The client may be gone already, and then nothing would ever read or
    // destroy the stream.
    if (response.destroyed) {
      readstream.destroy();
      return;
    }

    // Without a listener a failing stream is an uncaught error of the process.
    readstream.on('error', (error) => {
      Logger.error(error, CrudController.name);

      if (response.headersSent) {
        response.destroy();
        return;
      }

      // Nothing was sent yet, so the request still gets an answer. The file
      // can be gone although its info was found: the info is remembered.
      for (const name of response.getHeaderNames()) response.removeHeader(name);
      const missing = (error as { code?: string }).code === 'ENOENT';
      response
        .status(missing ? 404 : 500)
        .json({ details: missing ? 'Invalid id' : 'Internal server error' });
    });

    response.on('close', () => {
      readstream.destroy();
    });

    if (range) {
      response.status(206);
      response.set({
        'Accept-Ranges': 'bytes',
        'Content-Type': fileInfo.contentType,
        'Content-Range': `bytes ${range.start}-${range.end - 1}/${fileInfo.length}`,
        'Content-Length': range.end - range.start,
        'Content-Disposition': `attachment; filename="${encodeURI(fileInfo.fileName)}"`,
      });
    } else {
      response.status(200);
      response.set({
        'Accept-Ranges': 'bytes',
        'Content-Type': fileInfo.contentType,
        'Content-Length': fileInfo.length,
        'Content-Disposition': `attachment; filename="${encodeURI(fileInfo.fileName)}"`,
      });
    }

    readstream.pipe(response);
  }

  @UseGuards(AuthJwtGuard)
  @Delete('attachments/:id')
  async deleteAttachment(
    @Param('id') id: string,
    @User() user?: IUser,
  ): Promise<void> {
    await this.service.authorizeAttachment('delete', id, user);
    await this.service.deleteAttachment(id);
  }

  protected getQueryObject(
    queryObject: Record<string, unknown>,
    isExport = false,
  ): IQ2mResult {
    const maxLimit = isExport
      ? (this.queryConfig?.maxExportLimit ?? DEFAULT_MAX_EXPORT_LIMIT)
      : (this.queryConfig?.maxQueryLimit ?? DEFAULT_MAX_QUERY_LIMIT);

    return parseHttpQuery(queryObject, { maxLimit });
  }

  protected parseToXlsx(data: T[]) {
    if (!data || !data.length) {
      return '';
    }

    const { res } = this.getDataWithFields(data);

    const ws = XLSX.utils.json_to_sheet(res);

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'data');

    return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
  }

  protected parseToCsv(data: T[]): string {
    if (!data || !data.length) {
      return '';
    }

    const { res, fields } = this.getDataWithFields(data);

    const safeRows = res.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'string' &&
          (/^\s*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value))
            ? "'" + value
            : value,
        ]),
      ),
    );
    return new Parser({ fields }).parse(safeRows);
  }

  protected getDataWithFields(data: Array<T>): { res: T[]; fields: string[] } {
    const fields: string[] = [];

    const execute = (
      row: object,
      baseKey: string,
      baseRow: Record<string, unknown>,
    ) => {
      // The rows are flattened in place, whatever entity type they are.
      const item = row as Record<string, unknown>;

      Object.keys(item).forEach((key) => {
        const current = item[key];

        if (typeof current === 'string' && current) {
          item[key] = current.replace(/<[^>]*>?/gm, '');
        }

        if (current instanceof Date) {
          item[key] = moment(current)
            .tz('Europe/Warsaw')
            .format('YYYY-MM-DD HH:mm:ss');
        }

        const val = item[key];

        if (_.isArray(val)) {
          return;
        } else if (_.isObject(val) && Object.keys(val).length) {
          execute(val, baseKey + key + '_', baseRow);
        } else if (baseKey) {
          baseRow[baseKey + key] = val;
          if (!fields.some((f) => f === baseKey + key))
            fields.push(baseKey + key);
        } else {
          if (!fields.some((f) => f === key)) fields.push(key);
        }
      });
    };

    data.forEach((item) => {
      execute(item, '', item as Record<string, unknown>);
    });

    data.forEach((item) => {
      const row = item as Record<string, unknown>;

      Object.keys(row).forEach((key) => {
        if (!fields.some((f) => f === key)) {
          delete row[key];
        }
      });
    });

    return { res: data, fields };
  }
}
