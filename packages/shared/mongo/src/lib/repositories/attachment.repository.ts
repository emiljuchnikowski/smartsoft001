import { Injectable } from '@nestjs/common';
import { MongoClient } from 'mongodb';
import * as mongo from 'mongodb';

import {
  DomainValidationError,
  IEntity,
  IAttachmentRepository,
} from '@smartsoft001/domain-core';

import { finished, Readable, Stream } from 'stream';

import { MongoConfig } from '../mongo.config';
import { getMongoUrl } from '../mongo.utils';

@Injectable()
export class MongoAttachmentRepository<
  T extends IEntity<string>,
> extends IAttachmentRepository<T> {
  constructor(private config: MongoConfig) {
    super();
  }

  async upload(
    data: {
      id: string;
      fileName: string;
      stream: Stream;
      mimeType: string;
      encoding: string;
    },
    options?: { streamCallback?: (r: mongo.GridFSBucketWriteStream) => void },
  ): Promise<void> {
    // Watched before anything is awaited: a source that fails or is closed
    // while the storage is being reached would otherwise go unnoticed.
    let sourceFailure: Error | undefined;
    let onSourceFailure = (error: Error) => {
      sourceFailure = error;
    };
    finished(data.stream as Readable, { writable: false }, (error) => {
      if (error) onSourceFailure(error);
    });

    // One connection, so that the removal of a failed upload is sent after
    // the chunk writes that are still on their way.
    const client = await MongoClient.connect(this.getUrl(), {
      maxPoolSize: 1,
    });

    try {
      const db = client.db(this.config.database);
      const bucket = new mongo.GridFSBucket(db, {
        bucketName: this.config.collection,
      });

      // A failed upload removes every chunk stored under its id, so the id
      // must not belong to a file that is already stored.
      if (
        await bucket.find({ _id: this.fileId(data.id) }, { limit: 1 }).hasNext()
      ) {
        throw new DomainValidationError(
          `Attachment ${data.id} is already stored`,
        );
      }

      if (sourceFailure) throw sourceFailure;

      await new Promise<void>((res, rej) => {
        const writeStream = bucket.openUploadStreamWithId(
          data.id as any,
          data.fileName,
          {
            metadata: { contentType: data.mimeType },
          },
        );

        if (options?.streamCallback) options.streamCallback(writeStream);

        // The first failure, of the source or of the storage, is the one
        // reported, after the part already stored has been removed.
        let failed = false;
        const fail = (error: Error) => {
          if (failed) return;
          failed = true;
          writeStream.abort().then(
            () => rej(error),
            () => rej(error),
          );
        };
        onSourceFailure = fail;

        data.stream.pipe(writeStream as any);

        writeStream.on('error', fail);

        writeStream.on('finish', () => {
          res();
        });
      });
    } finally {
      await client.close();
    }
  }

  async getInfo(
    id: string,
  ): Promise<{ fileName: string; contentType: string; length: number } | null> {
    const client = await MongoClient.connect(this.getUrl());

    try {
      const db = client.db(this.config.database);

      const bucket = new mongo.GridFSBucket(db, {
        bucketName: this.config.collection,
      });

      const items = await bucket
        .find({
          _id: id as any,
        })
        .toArray();

      if (!items || items.length === 0) return null;

      return {
        fileName: items[0].filename,
        // mongodb 7 removed the deprecated top-level contentType - files written
        // by older driver versions still carry it, so fall back to it
        contentType:
          (items[0].metadata?.['contentType'] as string) ??
          (items[0] as { contentType?: string }).contentType,
        length: items[0].length,
      };
    } finally {
      await client.close();
    }
  }

  async getStream(
    id: string,
    options?: { start: number; end?: number },
  ): Promise<Readable> {
    const client = await MongoClient.connect(this.getUrl());

    const db = client.db(this.config.database);
    const bucket = new mongo.GridFSBucket(db, {
      bucketName: this.config.collection,
    });

    let range = options;
    if (options && options.end === undefined) {
      // The driver needs both ends of a range, so an open one gets the
      // length of the file as its end.
      try {
        const [file] = await bucket
          .find({ _id: this.fileId(id) }, { limit: 1 })
          .toArray();
        range = file ? { start: options.start, end: file.length } : undefined;
      } catch (error) {
        await client.close();
        throw error;
      }
    }

    const stream = bucket.openDownloadStream(id as any, range);

    // The stream reads through this connection, so the connection is closed
    // only when the stream is done: read to its end, destroyed or failed.
    finished(stream, () => {
      client.close().catch(() => undefined);
    });

    return stream;
  }

  async delete(id: string): Promise<void> {
    const client = await MongoClient.connect(this.getUrl());

    const db = client.db(this.config.database);
    const bucket = new mongo.GridFSBucket(db, {
      bucketName: this.config.collection,
    });

    try {
      await bucket.delete(id as any);
    } finally {
      await client.close();
    }
  }

  // GridFS types its ids as ObjectId; the files of this repository have
  // string ids.
  private fileId(id: string): mongo.ObjectId {
    return id as unknown as mongo.ObjectId;
  }

  private getUrl(): string {
    return getMongoUrl(this.config);
  }
}
