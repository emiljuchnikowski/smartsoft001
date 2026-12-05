import { Observable } from 'rxjs';

import { IUser } from '@smartsoft001/users';

import { IEntity, ISpecification } from './interfaces';

/**
 * The transaction opened by `IUnitOfWork.scope`. Application code only passes
 * it on, as `IItemRepositoryOptions.transaction`, to every repository call
 * that has to join the transaction.
 */
export interface ITransaction {
  /**
   * The storage connection the transaction runs on. Meant for repository
   * implementations; its type depends on the storage, hence `any`.
   */
  connection: any;
}

/**
 * Runs several repository calls as one transaction: either all of them take
 * effect or none does. Each storage has its own implementation, for example
 * `MongoUnitOfWork` in `@smartsoft001/mongo`.
 */
export abstract class IUnitOfWork {
  /**
   * Opens a transaction, runs `definition` inside it and commits when
   * `definition` resolves. An implementation may run `definition` more than
   * once: `MongoUnitOfWork` repeats it after a transient storage error. So
   * whatever `definition` does outside the transaction has to be safe to
   * repeat.
   *
   * @param definition - The calls that make up the unit. Each of them has to
   * get the given transaction in its options; a call without it runs outside
   * the transaction and is not rolled back. The methods that read by
   * criteria or by a specification, the counts and `clear` take no
   * transaction, so they do not see the uncommitted changes.
   * @throws The error that `definition` rejected with, after the transaction
   * has been rolled back, or the error of a failed commit.
   *
   * @example
   * ```ts
   * await this.unitOfWork.scope(async (transaction) => {
   *   await this.itemRepository.updatePartial(
   *     { id: firstId, status: 'finished' },
   *     user,
   *     { transaction },
   *   );
   *
   *   await this.itemRepository.updatePartial(
   *     { id: secondId, status: 'finished' },
   *     user,
   *     { transaction },
   *   );
   * });
   * ```
   */
  abstract scope(
    definition: (transaction: ITransaction) => Promise<void>,
  ): Promise<void>;
}

/**
 * Options of the `IItemRepository` methods that can take part in a
 * transaction.
 */
export interface IItemRepositoryOptions {
  /** The transaction the call joins, as received in `IUnitOfWork.scope`. */
  transaction: ITransaction;
}

/**
 * Storage of the entities of one type. Domain and application code depend on
 * this contract and not on a database; a NestJS module binds an
 * implementation to it, for example `MongoItemRepository` from
 * `@smartsoft001/mongo`.
 *
 * Criteria are query objects: field names with the values they must have,
 * and the query operators of the storage. The specifications of this package
 * use `$or` and `$and` of MongoDB.
 *
 * @template T - Type of the stored entity.
 */
export abstract class IItemRepository<T extends IEntity<string>> {
  /**
   * Stores a new entity. The caller sets its `id`: the repository does not
   * generate one, and the `id` must not be in use.
   *
   * @param user - The user the change is attributed to; `null` when it has
   * no author.
   */
  abstract create(
    item: T,
    user: IUser | null,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Stores several new entities in one call. Each `id` has to be set and not
   * in use, as in `create`, and the list must not be empty. Without a
   * transaction, a failure may leave a part of the list stored.
   *
   * @param user - The user the change is attributed to.
   */
  abstract createMany(
    list: T[],
    user: IUser,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Replaces the stored entity that has the `id` of `item` with `item`, so a
   * field missing from `item` is removed. Use `updatePartial` to change only
   * some fields. Does nothing when no entity has this `id`.
   *
   * @param user - The user the change is attributed to; `null` when it has
   * no author.
   */
  abstract update(
    item: T,
    user: IUser | null,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Sets the fields present in `item` and leaves the other fields of the
   * stored entity as they are. Each field is replaced as a whole: a nested
   * object is not merged with the stored one. Does nothing when no entity
   * has this `id`.
   *
   * @param user - The user the change is attributed to; `null` when it has
   * no author.
   */
  abstract updatePartial(
    item: Partial<T> & { id: string },
    user: IUser | null,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Sets the fields of `set` on every entity that matches `criteria`.
   *
   * @param user - The user the change is attributed to.
   */
  abstract updatePartialManyByCriteria(
    criteria: any,
    set: Partial<T>,
    user: IUser,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Atomically sets `set` on the entity with this `id`, but only while every
   * field in `expected` still equals the given value (`null` matches a missing
   * field). Use it for optimistic concurrency: read, decide, then write only if
   * nobody changed the fields you decided on.
   *
   * Optional, so existing repositories keep compiling. Callers must fall back
   * to an unconditional write when it is missing, which keeps last-writer-wins
   * semantics, so implement it in any repository that backs concurrent writers.
   * Equality only: values are compared as literals, never as query operators.
   *
   * @param expected - Fields and the values they must still hold.
   * @param set - The fields to write when they do.
   * @param user - The user the change is attributed to; `null` when it has
   * no author.
   * @returns `true` when the entity matched and was updated, `false` when it
   * is missing or another writer changed one of the `expected` fields first.
   */
  compareAndSet?(
    id: string,
    expected: Partial<T>,
    set: Partial<T>,
    user: IUser | null,
    options?: IItemRepositoryOptions,
  ): Promise<boolean>;

  /**
   * Sets the fields of `set` on every entity that meets `spec`.
   *
   * @param user - The user the change is attributed to.
   */
  abstract updatePartialManyBySpecification(
    spec: ISpecification,
    set: Partial<T>,
    user: IUser,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Removes the entity with this `id`. Does nothing when no entity has it.
   *
   * @param user - The user the change is attributed to.
   */
  abstract delete(
    id: string,
    user: IUser,
    options?: IItemRepositoryOptions,
  ): Promise<void>;

  /**
   * Reads the entity with this `id`.
   *
   * @returns The entity, or `null` when no entity has this `id`.
   */
  abstract getById(
    id: string,
    repoOptions?: IItemRepositoryOptions,
  ): Promise<T | null>;

  /**
   * Reads the entities that match `criteria`.
   *
   * @param options - Settings of the read, such as paging and sorting. The
   * implementation defines the keys: `MongoItemRepository` reads, among
   * others, `skip`, `limit`, `sort` and `project`.
   * @returns In `data` the entities found, limited by `options`; in
   * `totalCount` the number of all entities that match, regardless of
   * paging.
   */
  abstract getByCriteria(
    criteria: any,
    options?: any,
  ): Promise<{ data: T[]; totalCount: number }>;

  /**
   * Reads the entities that meet `spec`.
   *
   * @param options - Settings of the read, such as paging and sorting. The
   * implementation defines the keys: `MongoItemRepository` reads, among
   * others, `skip`, `limit`, `sort` and `project`.
   * @returns In `data` the entities found, limited by `options`; in
   * `totalCount` the number of all entities that meet `spec`, regardless of
   * paging.
   */
  abstract getBySpecification(
    spec: ISpecification,
    options?: any,
  ): Promise<{ data: T[]; totalCount: number }>;

  /**
   * Counts the entities that match `criteria` without reading them.
   */
  abstract countByCriteria(criteria: any): Promise<number>;

  /**
   * Counts the entities that meet `spec` without reading them.
   */
  abstract countBySpecification(spec: ISpecification): Promise<number>;

  /**
   * Removes every entity of this repository.
   *
   * @param user - The user the change is attributed to. The type also admits
   * `IItemRepositoryOptions`, but `MongoItemRepository` reads the argument as
   * the user.
   */
  abstract clear(user: IUser | IItemRepositoryOptions): Promise<void>;

  /**
   * Reports every creation, change and removal of an entity that happens
   * while the returned stream is subscribed. The stream does not complete;
   * unsubscribe to release the storage connection it holds.
   *
   * @param criteria - With `id`, only changes of that entity are reported; an
   * empty object reports the changes of all entities.
   * @returns A stream of change descriptions. Their shape is defined by the
   * implementation, hence `any`: `MongoItemRepository` emits
   * `ItemChangedData` (`id`, `type`, `data`).
   */
  abstract changesByCriteria(criteria: { id?: string }): Observable<any>;
}

/**
 * Storage of files attached to entities: the content as a stream, together
 * with the file name and the content type. A NestJS module binds an
 * implementation to it, for example `MongoAttachmentRepository` from
 * `@smartsoft001/mongo`, which keeps the files in GridFS.
 *
 * @template T - Type of the entity the files belong to. No method uses it.
 */
export abstract class IAttachmentRepository<T extends IEntity<string>> {
  /**
   * Stores the content of `data.stream` as a new file.
   *
   * @param data - The file: the `id` it is stored under, which must not be
   * in use; the `fileName` and the `mimeType`, which `getInfo` returns later
   * (the type as `contentType`); the content in `stream`; and the transfer
   * `encoding` reported by the upload parser, which
   * `MongoAttachmentRepository` does not store.
   * @param options - `streamCallback` gets the write stream of the storage
   * before the content goes into it, for example to follow the progress.
   * @returns A promise that resolves when the whole content is stored.
   */
  abstract upload(
    data: {
      id: string;
      fileName: string;
      stream: any;
      mimeType: string;
      encoding: string;
    },
    options?: { streamCallback?: (r: any) => void },
  ): Promise<void>;

  /**
   * Reads the description of a file without its content.
   *
   * @returns The file name, the content type and the `length` in bytes, or
   * `null` when no file has this `id`.
   */
  abstract getInfo(
    id: string,
  ): Promise<{ fileName: string; contentType: string; length: number } | null>;

  /**
   * Opens the content of a file for reading.
   *
   * @param options - Limits the read to a part of the file: it starts at byte
   * `start`, counted from 0, and stops before byte `end`, so the HTTP range
   * `bytes=0-499` is `{ start: 0, end: 500 }`. Always give `end`: to read up
   * to the end of the file, pass the `length` from `getInfo`.
   * @returns A readable stream of the content. The promise may resolve also
   * when no file has this `id`; the stream then fails when it is read, so
   * call `getInfo` first and handle the `error` event of the stream.
   */
  abstract getStream(
    id: string,
    options?: { start: number; end?: number },
  ): Promise<any>;

  /**
   * Removes the file with this `id`. `MongoAttachmentRepository` rejects
   * when no file has it.
   */
  abstract delete(id: string): Promise<void>;
}
