import { GridFSBucket, MongoClient } from 'mongodb';

import { DomainValidationError, IEntity } from '@smartsoft001/domain-core';

import { Readable, Writable } from 'stream';

import { MongoConfig } from '../mongo.config';
import { MongoAttachmentRepository } from './attachment.repository';

jest.mock('mongodb', () => ({
  MongoClient: { connect: jest.fn() },
  GridFSBucket: jest.fn(),
}));

type UploadDouble = Writable & { stored: () => string; abort: jest.Mock };

// A real writable in place of the driver's upload stream, so that piping,
// finishing and failing behave as they do with the driver.
function uploadDouble(failWith?: Error): UploadDouble {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (failWith) return done(failWith);
      chunks.push(chunk);
      done();
    },
  }) as UploadDouble;
  stream.stored = () => Buffer.concat(chunks).toString();
  stream.abort = jest.fn().mockResolvedValue(undefined);

  return stream;
}

// A source that delivers one chunk and then fails.
function failingSource(error: Error): Readable {
  let delivered = false;

  return new Readable({
    read() {
      if (delivered) return this.destroy(error);
      delivered = true;
      this.push(Buffer.from('abc'));
    },
  });
}

// A stream that delivers only what the test pushes into it.
function manualStream(): Readable {
  return new Readable({ read: () => undefined });
}

async function read(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);

  return Buffer.concat(chunks).toString();
}

async function settled(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe('shared-mongo: MongoAttachmentRepository connections', () => {
  const config: MongoConfig = {
    host: 'localhost',
    port: 27017,
    database: 'test',
    collection: 'files',
  };
  let repository: MongoAttachmentRepository<IEntity<string>>;
  let client: { db: jest.Mock; close: jest.Mock };
  let bucket: {
    openUploadStreamWithId: jest.Mock;
    openDownloadStream: jest.Mock;
    find: jest.Mock;
    delete: jest.Mock;
  };

  function file(stream: Readable) {
    return {
      id: 'file-1',
      fileName: 'notes.txt',
      stream,
      mimeType: 'text/plain',
      encoding: '7bit',
    };
  }

  beforeEach(() => {
    client = { db: jest.fn(() => ({})), close: jest.fn(async () => undefined) };
    bucket = {
      openUploadStreamWithId: jest.fn(),
      openDownloadStream: jest.fn(),
      find: jest.fn(),
      delete: jest.fn(),
    };
    // No file is stored yet, unless a test says otherwise.
    bucket.find.mockReturnValue({
      hasNext: async () => false,
      toArray: async () => [],
    });
    (MongoClient.connect as jest.Mock).mockResolvedValue(client);
    (GridFSBucket as unknown as jest.Mock).mockImplementation(() => bucket);
    repository = new MongoAttachmentRepository<IEntity<string>>(config);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('upload', () => {
    it('closes its connection once the content is stored', async () => {
      const upload = uploadDouble();
      bucket.openUploadStreamWithId.mockReturnValue(upload);

      await repository.upload(file(Readable.from([Buffer.from('abc')])));

      expect(upload.stored()).toBe('abc');
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('rejects when the source fails, removes the stored part and closes its connection', async () => {
      const upload = uploadDouble();
      bucket.openUploadStreamWithId.mockReturnValue(upload);
      const failure = new Error('source failed');

      await expect(
        repository.upload(file(failingSource(failure))),
      ).rejects.toThrow(failure);

      expect(upload.abort).toHaveBeenCalledTimes(1);
      expect(client.close).toHaveBeenCalledTimes(1);
    }, 1000);

    it('rejects when the storage fails, removes the stored part and closes its connection', async () => {
      const failure = new Error('write failed');
      const upload = uploadDouble(failure);
      bucket.openUploadStreamWithId.mockReturnValue(upload);

      await expect(
        repository.upload(file(Readable.from([Buffer.from('abc')]))),
      ).rejects.toThrow(failure);

      expect(upload.abort).toHaveBeenCalledTimes(1);
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('refuses an id that already has a file, before it writes anything', async () => {
      bucket.find.mockReturnValue({ hasNext: async () => true });

      await expect(
        repository.upload(file(Readable.from([Buffer.from('abc')]))),
      ).rejects.toThrow(DomainValidationError);

      expect(bucket.openUploadStreamWithId).not.toHaveBeenCalled();
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('rejects when the source is closed before its end', async () => {
      const upload = uploadDouble();
      bucket.openUploadStreamWithId.mockReturnValue(upload);
      const source = manualStream();
      source.push(Buffer.from('abc'));

      const uploading = repository.upload(file(source));
      await settled();
      source.destroy();

      await expect(uploading).rejects.toThrow('Premature close');
      expect(upload.abort).toHaveBeenCalledTimes(1);
      expect(client.close).toHaveBeenCalledTimes(1);
    }, 1000);

    it('rejects with the failure of a source that failed while the storage was being reached', async () => {
      const failure = new Error('source failed early');
      const source = manualStream();
      (MongoClient.connect as jest.Mock).mockImplementation(async () => {
        source.destroy(failure);
        await settled();

        return client;
      });

      await expect(repository.upload(file(source))).rejects.toThrow(failure);

      expect(bucket.openUploadStreamWithId).not.toHaveBeenCalled();
      expect(client.close).toHaveBeenCalledTimes(1);
    }, 1000);

    it('reports the failure of the source when removing the stored part fails too', async () => {
      const upload = uploadDouble();
      upload.abort.mockRejectedValue(new Error('abort failed'));
      bucket.openUploadStreamWithId.mockReturnValue(upload);
      const failure = new Error('source failed');

      await expect(
        repository.upload(file(failingSource(failure))),
      ).rejects.toThrow(failure);

      expect(client.close).toHaveBeenCalledTimes(1);
    }, 1000);

    it('writes through a single connection, so that the removal of a failed upload follows its writes', async () => {
      bucket.openUploadStreamWithId.mockReturnValue(uploadDouble());

      await repository.upload(file(Readable.from([Buffer.from('abc')])));

      expect(MongoClient.connect).toHaveBeenCalledWith(
        'mongodb://localhost:27017?authSource=test',
        { maxPoolSize: 1 },
      );
    });
  });

  describe('getInfo', () => {
    it('closes its connection after reading the info', async () => {
      bucket.find.mockReturnValue({
        toArray: async () => [
          {
            filename: 'notes.txt',
            metadata: { contentType: 'text/plain' },
            length: 3,
          },
        ],
      });

      expect(await repository.getInfo('file-1')).toEqual({
        fileName: 'notes.txt',
        contentType: 'text/plain',
        length: 3,
      });
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('closes its connection when no file has the id', async () => {
      bucket.find.mockReturnValue({ toArray: async () => [] });

      expect(await repository.getInfo('missing')).toBeNull();
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('closes its connection when the query fails', async () => {
      const failure = new Error('query failed');
      bucket.find.mockReturnValue({
        toArray: async () => {
          throw failure;
        },
      });

      await expect(repository.getInfo('file-1')).rejects.toThrow(failure);
      expect(client.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('getStream', () => {
    it('keeps its connection while the stream is read and closes it at the end', async () => {
      const download = manualStream();
      bucket.openDownloadStream.mockReturnValue(download);

      const stream = await repository.getStream('file-1');
      download.push(Buffer.from('abc'));
      await settled();
      expect(client.close).not.toHaveBeenCalled();

      download.push(null);
      expect(await read(stream)).toBe('abc');
      await settled();
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('reads to the end of the file when a range has no end', async () => {
      bucket.find.mockReturnValue({
        toArray: async () => [{ filename: 'notes.txt', length: 20 }],
      });
      bucket.openDownloadStream.mockReturnValue(manualStream());

      await repository.getStream('file-1', { start: 5 });

      expect(bucket.openDownloadStream).toHaveBeenCalledWith('file-1', {
        start: 5,
        end: 20,
      });
    });

    it('closes its connection when the length of the file cannot be read', async () => {
      const failure = new Error('query failed');
      bucket.find.mockReturnValue({
        toArray: async () => {
          throw failure;
        },
      });

      await expect(
        repository.getStream('file-1', { start: 5 }),
      ).rejects.toThrow(failure);
      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('closes its connection when the stream is destroyed before its end', async () => {
      bucket.openDownloadStream.mockReturnValue(manualStream());

      const stream = await repository.getStream('file-1');
      stream.destroy();
      await settled();

      expect(client.close).toHaveBeenCalledTimes(1);
    });

    it('closes its connection when the stream fails and still reports the failure', async () => {
      const failure = new Error('file not found');
      bucket.openDownloadStream.mockReturnValue(
        new Readable({
          read() {
            this.destroy(failure);
          },
        }),
      );

      const stream = await repository.getStream('file-1');

      await expect(read(stream)).rejects.toThrow(failure);
      await settled();
      expect(client.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('delete', () => {
    it('closes its connection when the delete fails', async () => {
      const failure = new Error('file not found');
      bucket.delete.mockRejectedValue(failure);

      await expect(repository.delete('missing')).rejects.toThrow(failure);
      expect(client.close).toHaveBeenCalledTimes(1);
    });
  });
});
