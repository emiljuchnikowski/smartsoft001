import { Injectable } from '@nestjs/common';
import { MongoClient } from 'mongodb';
import * as mongo from 'mongodb';

import { IEntity, IAttachmentRepository } from '@smartsoft001/domain-core';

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
    const client = await MongoClient.connect(this.getUrl());

    try {
      await new Promise<void>((res, rej) => {
        const db = client.db(this.config.database);
        const bucket = new mongo.GridFSBucket(db, {
          bucketName: this.config.collection,
        });

        const writeStream = bucket.openUploadStreamWithId(
          data.id as any,
          data.fileName,
          {
            metadata: { contentType: data.mimeType },
          },
        );

        if (options?.streamCallback) options.streamCallback(writeStream);

        // A failing source never ends the write stream, so nothing else
        // would settle this promise or remove the part already stored.
        data.stream.once('error', (error) => {
          writeStream.abort().then(
            () => rej(error),
            () => rej(error),
          );
        });

        data.stream.pipe(writeStream as any);

        writeStream.on('error', (error) => {
          rej(error);
        });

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

    const stream = bucket.openDownloadStream(id as any, options);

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

  private getUrl(): string {
    return getMongoUrl(this.config);
  }
}
