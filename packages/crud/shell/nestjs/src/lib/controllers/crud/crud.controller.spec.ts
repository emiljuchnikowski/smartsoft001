import 'reflect-metadata';

import { HttpException, Logger, NotFoundException } from '@nestjs/common';
import { Request, Response } from 'express';
import * as XLSX from 'xlsx';

import { CrudService } from '@smartsoft001/crud-shell-app-services';

import { Readable, Writable } from 'stream';

import { CrudController } from './crud.controller';
import * as q2mModule from './query-to-mongo';
import * as attachmentModule from './read-attachment';

jest.mock('xlsx');
jest.mock('json2csv', () => ({
  Parser: jest.fn().mockImplementation(() => ({ parse: jest.fn(() => 'csv') })),
}));

// busboy 1.x exports a factory function (no class, no `default`), and its
// 'file' event carries `(name, stream, info)`; the mock mirrors that shape.
const busboyInstance = { on: jest.fn() };
jest.mock('busboy', () => jest.fn(() => busboyInstance));

const ATTACHMENT = Buffer.from('0123456789abcdefghij');

// Collects what the controller sends, like the response of the HTTP server.
class ResponseDouble extends Writable {
  statusCode = 200;
  headers: Record<string, unknown> = {};
  body = Buffer.alloc(0);
  answer: unknown;
  headersSent = false;

  status(code: number) {
    this.statusCode = code;
    return this;
  }

  set(headers: Record<string, unknown>) {
    Object.assign(this.headers, headers);
    return this;
  }

  getHeaderNames() {
    return Object.keys(this.headers);
  }

  removeHeader(name: string) {
    delete this.headers[name];
  }

  json(answer: unknown) {
    this.headersSent = true;
    this.answer = answer;
    this.end();
    return this;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void) {
    this.headersSent = true;
    this.body = Buffer.concat([this.body, chunk]);
    done();
  }
}

// A stream that delivers only what the test pushes into it.
function manualStream(): Readable {
  return new Readable({ read: () => undefined });
}

function failingStream(failure: Error): Readable {
  return new Readable({
    read() {
      this.destroy(failure);
    },
  });
}

describe('crud-nestjs: CrudController', () => {
  let service: jest.Mocked<CrudService<any>>;
  let controller: CrudController<any>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      createMany: jest.fn(),
      readById: jest.fn(),
      read: jest.fn(),
      update: jest.fn(),
      updatePartial: jest.fn(),
      delete: jest.fn(),
      uploadAttachment: jest.fn(),
      getAttachmentInfo: jest.fn(),
      getAttachmentStream: jest.fn(),
      deleteAttachment: jest.fn(),
      authorizeAttachment: jest.fn(),
      getAttachmentLimits: jest.fn(() => ({ maxBytes: 1024, maxFields: 0 })),
    } as any;
    controller = new CrudController(service);
  });

  describe('constructor', () => {
    it('should assign service', () => {
      expect(controller['service']).toBe(service);
    });
  });

  describe('static getLink', () => {
    it('should return correct link', () => {
      const req = {
        protocol: 'http',
        headers: { host: 'localhost' },
        url: '/api',
      } as Request;
      expect(CrudController.getLink(req)).toBe('http://localhost/api');
    });
  });

  describe('getQueryObject', () => {
    it('should call q2m and return result', () => {
      const query = { a: 1, b: 2 };
      const result = { criteria: {}, options: {}, links: jest.fn() };
      jest.spyOn(q2mModule, 'q2m').mockReturnValue(result);
      expect(controller['getQueryObject'](query)).toBe(result);
    });
  });

  describe('uploadAttachment', () => {
    it('should preserve parsed file metadata after authorizing the upload', async () => {
      const handlers: Record<string, (...args: any[]) => void> = {};
      busboyInstance.on.mockImplementation((event: string, handler) => {
        handlers[event] = handler;
        return busboyInstance;
      });
      const request = {
        headers: { 'content-type': 'multipart/form-data; boundary=x' },
        pipe: jest.fn(),
      } as unknown as Request;

      const parsed = jest
        .spyOn(attachmentModule, 'readAttachment')
        .mockResolvedValue({
          data: Buffer.from('image'),
          fileName: 'photo.png',
          encoding: '7bit',
          mimeType: 'image/png',
        });
      const response = { set: jest.fn(), json: jest.fn() };
      await controller.uploadAttachment(request, response as any);
      expect(service.authorizeAttachment).toHaveBeenCalledWith(
        'create',
        expect.any(String),
        undefined,
      );
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({ length: 5 }),
      );
      parsed.mockRestore();

      expect(service.uploadAttachment).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: 'photo.png',
          encoding: '7bit',
          mimeType: 'image/png',
        }),
      );
    });
  });

  describe('downloadAttachment', () => {
    it('should respond 404 when there is no attachment with that id', async () => {
      service.getAttachmentInfo.mockResolvedValue(null);
      const request = { headers: {} } as Request;
      const response = { status: jest.fn(), set: jest.fn() } as any;

      await expect(
        controller.downloadAttachment('missing', request, response),
      ).rejects.toThrow(NotFoundException);
      expect(service.getAttachmentStream).not.toHaveBeenCalled();
    });

    describe('of a stored file of 20 bytes', () => {
      let response: ResponseDouble;

      function request(range?: string): Request {
        return { headers: range ? { range } : {} } as Request;
      }

      async function download(range?: string): Promise<ResponseDouble> {
        const closed = new Promise((resolve) => response.on('close', resolve));
        await controller.downloadAttachment(
          'file-1',
          request(range),
          response as unknown as Response,
        );
        await closed;

        return response;
      }

      beforeEach(() => {
        response = new ResponseDouble();
        service.getAttachmentInfo.mockResolvedValue({
          fileName: 'notes.txt',
          contentType: 'text/plain',
          length: ATTACHMENT.length,
        });
        // Follows the storage contract: a range stops before `end`, and the
        // MongoDB implementation refuses a range that has no `end`.
        service.getAttachmentStream.mockImplementation(async (_id, options) => {
          if (options && typeof options.end !== 'number') {
            throw new Error('End option must be defined');
          }

          return Readable.from([
            options
              ? ATTACHMENT.subarray(options.start, options.end)
              : ATTACHMENT,
          ]);
        });
      });

      it.each([
        ['bytes=2-5', '2345', 'bytes 2-5/20'],
        ['Bytes=2-5', '2345', 'bytes 2-5/20'],
        ['bytes=0-0', '0', 'bytes 0-0/20'],
        ['bytes=15-', 'fghij', 'bytes 15-19/20'],
        ['bytes=-5', 'fghij', 'bytes 15-19/20'],
        ['bytes=10-99', 'abcdefghij', 'bytes 10-19/20'],
        ['bytes=-50', '0123456789abcdefghij', 'bytes 0-19/20'],
      ])(
        'should answer %s with exactly those bytes',
        async (range, body, contentRange) => {
          await download(range);

          expect(response.body.toString()).toBe(body);
          expect(response.statusCode).toBe(206);
          expect(response.headers['Content-Range']).toBe(contentRange);
          expect(response.headers['Content-Length']).toBe(body.length);
        },
      );

      it.each(['bytes=20-', 'bytes=99-120', 'bytes=-0'])(
        'should refuse %s, which lies outside the file',
        async (range) => {
          const error = await controller
            .downloadAttachment(
              'file-1',
              request(range),
              response as unknown as Response,
            )
            .catch((thrown: unknown) => thrown);

          expect(error).toBeInstanceOf(HttpException);
          expect((error as HttpException).getStatus()).toBe(416);
          expect(response.headers['Content-Range']).toBe('bytes */20');
          expect(service.getAttachmentStream).not.toHaveBeenCalled();
        },
      );

      it.each([
        undefined,
        'items=0-5',
        'bytes=abc',
        'bytes=5-2',
        'bytes=0-1,5-6',
      ])(
        'should send the whole file for the range header %s',
        async (range) => {
          await download(range);

          expect(response.body.toString()).toBe('0123456789abcdefghij');
          expect(response.statusCode).toBe(200);
          expect(response.headers['Accept-Ranges']).toBe('bytes');
          expect(response.headers['Content-Length']).toBe(20);
          expect(response.headers['Content-Range']).toBeUndefined();
        },
      );

      it('should answer 404 when the file is gone although its info was found', async () => {
        jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
        const failure = Object.assign(new Error('FileNotFound'), {
          code: 'ENOENT',
        });
        service.getAttachmentStream.mockResolvedValue(failingStream(failure));

        await download();

        expect(response.statusCode).toBe(404);
        expect(response.answer).toEqual({ details: 'Invalid id' });
        expect(response.headers).toEqual({});
        expect(response.body).toHaveLength(0);
        expect(Logger.error).toHaveBeenCalledWith(failure, 'CrudController');
      });

      it('should answer 500 when the stream fails before any byte is sent', async () => {
        jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
        service.getAttachmentStream.mockResolvedValue(
          failingStream(new Error('storage is down')),
        );

        await download('bytes=2-5');

        expect(response.statusCode).toBe(500);
        expect(response.answer).toEqual({ details: 'Internal server error' });
        expect(response.headers).toEqual({});
      });

      it('should close the response when the stream fails after bytes were sent', async () => {
        jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
        const stream = manualStream();
        service.getAttachmentStream.mockResolvedValue(stream);

        const downloading = download();
        stream.push(Buffer.from('012'));
        await new Promise((resolve) => setImmediate(resolve));
        stream.destroy(new Error('storage is down'));
        await downloading;

        expect(response.body.toString()).toBe('012');
        expect(response.destroyed).toBe(true);
        expect(response.answer).toBeUndefined();
      });

      it('should destroy the stream when the client is gone before the download starts', async () => {
        const stream = manualStream();
        service.getAttachmentStream.mockResolvedValue(stream);
        response.destroy();

        await controller.downloadAttachment(
          'file-1',
          request(),
          response as unknown as Response,
        );

        expect(stream.destroyed).toBe(true);
      });

      it('should destroy the stream when the client leaves during the download', async () => {
        const stream = manualStream();
        service.getAttachmentStream.mockResolvedValue(stream);

        const downloading = download();
        stream.push(Buffer.from('012'));
        await new Promise((resolve) => setImmediate(resolve));
        response.destroy();
        await downloading;

        expect(stream.destroyed).toBe(true);
      });
    });

    describe('of a stored file without content', () => {
      let response: ResponseDouble;

      beforeEach(() => {
        response = new ResponseDouble();
        service.getAttachmentInfo.mockResolvedValue({
          fileName: 'empty.txt',
          contentType: 'text/plain',
          length: 0,
        });
        service.getAttachmentStream.mockImplementation(async () =>
          Readable.from([]),
        );
      });

      it('should send the empty file for a suffix range', async () => {
        const closed = new Promise((resolve) => response.on('close', resolve));

        await controller.downloadAttachment(
          'file-0',
          { headers: { range: 'bytes=-5' } } as Request,
          response as unknown as Response,
        );
        await closed;

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Length']).toBe(0);
        expect(response.body).toHaveLength(0);
      });

      it('should refuse a range that starts at its first byte', async () => {
        const error = await controller
          .downloadAttachment(
            'file-0',
            { headers: { range: 'bytes=0-' } } as Request,
            response as unknown as Response,
          )
          .catch((thrown: unknown) => thrown);

        expect((error as HttpException).getStatus()).toBe(416);
        expect(response.headers['Content-Range']).toBe('bytes */0');
      });
    });
  });

  describe('parseToCsv', () => {
    it('should return empty string for empty data', () => {
      expect(controller['parseToCsv']([])).toBe('');
    });
    it('should return csv string for data', () => {
      const data = [{ a: '1', b: '2' }];
      jest
        .spyOn(controller as any, 'getDataWithFields')
        .mockReturnValue({ res: data, fields: ['a', 'b'] });
      expect(controller['parseToCsv'](data)).toBe('csv');
    });
  });

  describe('parseToXlsx', () => {
    it('should return empty string for empty data', () => {
      expect(controller['parseToXlsx']([])).toBe('');
    });
    it('should call XLSX utils for data', () => {
      const data = [{ a: '1', b: '2' }];
      jest
        .spyOn(controller as any, 'getDataWithFields')
        .mockReturnValue({ res: data, fields: ['a', 'b'] });
      const jsonToSheet = jest
        .spyOn(XLSX.utils, 'json_to_sheet')
        .mockReturnValue({} as any);
      const bookNew = jest
        .spyOn(XLSX.utils, 'book_new')
        .mockReturnValue({} as any);
      const bookAppendSheet = jest
        .spyOn(XLSX.utils, 'book_append_sheet')
        .mockImplementation();
      const write = jest.spyOn(XLSX, 'write').mockReturnValue('buffer' as any);
      expect(controller['parseToXlsx'](data)).toBe('buffer');
    });
  });

  describe('getDataWithFields', () => {
    it('should flatten fields and remove html', () => {
      const data = [{ a: '<b>1</b>', b: { c: '2' } }];
      const result = controller['getDataWithFields'](data);
      expect(result.fields.includes('a')).toBe(true);
    });
    it('should remove keys not in fields', () => {
      const data = [{ a: '1', b: '2' }];
      const result = controller['getDataWithFields'](data);
      expect(
        Object.keys(result.res[0]).every((k) => result.fields.includes(k)),
      ).toBe(true);
    });
  });
});
