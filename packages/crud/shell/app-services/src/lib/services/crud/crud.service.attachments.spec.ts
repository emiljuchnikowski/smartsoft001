import 'reflect-metadata';

import { IAttachmentRepository, IEntity } from '@smartsoft001/domain-core';
import { SharedConfig } from '@smartsoft001/nestjs';

import { Readable, Stream, Writable } from 'stream';

import { CrudService } from './crud.service';

type StoredFile = { fileName: string; contentType: string; content: Buffer };

// Keeps files in memory and follows the contract of IAttachmentRepository:
// a range starts at byte `start` and stops before byte `end`.
class MemoryAttachmentRepository extends IAttachmentRepository<
  IEntity<string>
> {
  readonly files = new Map<string, StoredFile>();

  async upload(data: {
    id: string;
    fileName: string;
    stream: Stream;
    mimeType: string;
    encoding: string;
  }): Promise<void> {
    // Piped like the driver's upload stream: a resumed upload hands over a
    // combined stream, which can be piped but not iterated.
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const sink = new Writable({
        write(chunk: Buffer, _encoding, done) {
          chunks.push(Buffer.from(chunk));
          done();
        },
      });
      sink.on('finish', resolve);
      sink.on('error', reject);
      data.stream.pipe(sink);
    });

    this.files.set(data.id, {
      fileName: data.fileName,
      contentType: data.mimeType,
      content: Buffer.concat(chunks),
    });
  }

  async getInfo(id: string) {
    const file = this.files.get(id);
    if (!file) return null;

    return {
      fileName: file.fileName,
      contentType: file.contentType,
      length: file.content.length,
    };
  }

  async getStream(id: string, options?: { start: number; end?: number }) {
    const file = this.files.get(id);
    if (!file) throw new Error('FileNotFound');

    return Readable.from([
      options
        ? file.content.subarray(options.start, options.end)
        : file.content,
    ]);
  }

  async delete(id: string): Promise<void> {
    if (!this.files.delete(id)) throw new Error('FileNotFound');
  }
}

function file(id: string, content: string) {
  return {
    id,
    fileName: 'notes.txt',
    stream: Readable.from([Buffer.from(content)]),
    mimeType: 'text/plain',
    encoding: '7bit',
  };
}

describe('crud-app-services: CrudService attachments', () => {
  let attachments: MemoryAttachmentRepository;
  let service: CrudService<IEntity<string>>;

  beforeEach(() => {
    attachments = new MemoryAttachmentRepository();
    service = new CrudService<IEntity<string>>(
      undefined as never,
      undefined as never,
      attachments,
      { type: class Item {} } as SharedConfig,
    );
  });

  it('a resumed upload keeps the first bytes of the stored part and appends the new content', async () => {
    await attachments.upload(file('partial', '0123456789'));

    const id = await service.uploadAttachment(file('partial', 'ABC'), {
      start: 4,
    });

    expect(attachments.files.get(id)?.content.toString()).toBe('0123ABC');
    expect(attachments.files.has('partial')).toBe(false);
  });

  it('does not find the info of an attachment after it is deleted', async () => {
    await attachments.upload(file('report', 'abc'));
    expect(await service.getAttachmentInfo('report')).toEqual({
      fileName: 'notes.txt',
      contentType: 'text/plain',
      length: 3,
    });

    await service.deleteAttachment('report');

    expect(await service.getAttachmentInfo('report')).toBeNull();
  });

  it('asks the storage once for the info of the same attachment', async () => {
    await attachments.upload(file('report', 'abc'));
    const getInfo = jest.spyOn(attachments, 'getInfo');

    await service.getAttachmentInfo('report');
    const info = await service.getAttachmentInfo('report');

    expect(info).toEqual({
      fileName: 'notes.txt',
      contentType: 'text/plain',
      length: 3,
    });
    expect(getInfo).toHaveBeenCalledTimes(1);
  });

  it('asks the storage again after a lookup that failed', async () => {
    await attachments.upload(file('report', 'abc'));
    const failure = new Error('storage is down');
    jest.spyOn(attachments, 'getInfo').mockRejectedValueOnce(failure);

    await expect(service.getAttachmentInfo('report')).rejects.toThrow(failure);

    expect(await service.getAttachmentInfo('report')).toEqual({
      fileName: 'notes.txt',
      contentType: 'text/plain',
      length: 3,
    });
  });

  it('forgets the info of the partial attachment that a resumed upload replaces', async () => {
    await attachments.upload(file('partial', '0123456789'));
    await service.getAttachmentInfo('partial');

    await service.uploadAttachment(file('partial', 'ABC'), { start: 4 });

    expect(await service.getAttachmentInfo('partial')).toBeNull();
  });

  it('does not remember info that was read while the delete was running', async () => {
    await attachments.upload(file('report', 'abc'));
    const remove = attachments.delete.bind(attachments);
    jest.spyOn(attachments, 'delete').mockImplementation(async (id) => {
      await service.getAttachmentInfo(id);
      await remove(id);
    });

    await service.deleteAttachment('report');

    expect(await service.getAttachmentInfo('report')).toBeNull();
  });

  it('reads the info again after a stream of the attachment failed', async () => {
    await attachments.upload(file('report', 'abc'));
    await service.getAttachmentInfo('report');
    // Removed behind the back of this service, as another instance would.
    attachments.files.delete('report');
    jest.spyOn(attachments, 'getStream').mockResolvedValue(
      new Readable({
        read() {
          this.destroy(new Error('FileNotFound'));
        },
      }),
    );

    const stream = await service.getAttachmentStream('report');
    await new Promise((resolve) => stream.once('close', resolve).resume());

    expect(await service.getAttachmentInfo('report')).toBeNull();
  });

  it('finds the info of an attachment stored after it was asked for', async () => {
    expect(await service.getAttachmentInfo('late')).toBeNull();

    await attachments.upload(file('late', 'abcd'));

    expect(await service.getAttachmentInfo('late')).toEqual({
      fileName: 'notes.txt',
      contentType: 'text/plain',
      length: 4,
    });
  });
});
