import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import CombinedStream from 'combined-stream';
import { Guid } from 'guid-typescript';
import { Observable } from 'rxjs';

import { ICreateManyOptions } from '@smartsoft001/crud-domain';
import { ItemChangedData } from '@smartsoft001/crud-shell-dtos';
import {
  DomainValidationError,
  DomainForbiddenError,
  IAttachmentRepository,
  IEntity,
  IItemRepository,
  ISpecification,
} from '@smartsoft001/domain-core';
import { castModel, getInvalidFields, isModel } from '@smartsoft001/models';
import { PermissionService, SharedConfig } from '@smartsoft001/nestjs';
import { IUser } from '@smartsoft001/users';
import {
  GuidService,
  IPasswordHasher,
  Md5PasswordHasher,
  PASSWORD_HASHER,
} from '@smartsoft001/utils';

import { Readable, Stream } from 'stream';

/**
 * Credential fields the service treats specially on every entity:
 * `password` is hashed before it is stored and stripped before it is returned,
 * `passwordConfirm` is only ever a form helper and never stored.
 * `authRefreshToken` must never be included in a CRUD response.
 */
type WithCredentials = {
  password?: string;
  passwordConfirm?: string;
  authRefreshToken?: string;
};

/** One file of up to 10 MiB, unless `SharedConfig.attachmentMaxBytes` says otherwise. */
const DEFAULT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

@Injectable()
export class CrudService<T extends IEntity<string>> {
  private _logger = new Logger(CrudService.name, { timestamp: true });
  private _passwordHasher?: IPasswordHasher;
  private _attachmentInfo = new Map<
    string,
    Promise<{ fileName: string; contentType: string; length: number } | null>
  >();

  constructor(
    protected readonly permissionService: PermissionService,
    protected readonly repository: IItemRepository<T>,
    protected readonly attachmentRepository: IAttachmentRepository<T>,
    @Optional() protected readonly config?: SharedConfig,
    @Optional() protected readonly moduleRef?: ModuleRef,
  ) {
    if (!config?.type) {
      this._logger.warn(
        'No model type is configured (SharedConfig.type), request bodies are stored without model validation',
      );
    }
  }

  async create(data: T, user: IUser): Promise<string> {
    data.id = Guid.raw();

    try {
      this.permissionService.valid('create', user);

      const item = this.toModel(data);

      castModel(item, 'create', user.permissions);
      this.checkValidCreate(item, user.permissions);

      await this.hashCredentials(item);
      await this.repository.create(item, user);

      return item.id;
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  async createMany(
    data: T[],
    user: IUser,
    options: ICreateManyOptions,
  ): Promise<T[]> {
    data.forEach((item) => {
      item.id = Guid.raw();
    });

    try {
      this.permissionService.valid('create', user);

      data.forEach((item, index) => {
        data[index] = this.toModel(item);
      });

      data.forEach((item) => {
        castModel(item, 'create', user.permissions);
        this.checkValidCreate(item, user.permissions);
      });

      if (options && options.mode === 'replace') {
        await this.repository.clear(user);
      }

      for (let index = 0; index < data.length; index++) {
        await this.hashCredentials(data[index]);
      }

      await this.repository.createMany(data, user);
    } catch (e) {
      this._logger.error(e);
      throw e;
    }

    return data.map((item) => this.withoutCredentials(item));
  }

  /** Resolves to `null` when no item has that id; the caller decides what that means (the controller answers 404). */
  async readById(id: string, user: IUser): Promise<T | null> {
    try {
      this.permissionService.valid('read', user);
      const result = await this.repository.getById(id);

      if (!result) return null;

      return this.withoutCredentials(result);
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  async read(
    criteria: any,
    options: any,
    user: IUser,
  ): Promise<{ data: T[]; totalCount: number }> {
    try {
      this.permissionService.valid('read', user);
      const result = await this.repository.getByCriteria(criteria, options);
      return {
        ...result,
        data: result.data.map((item) => this.withoutCredentials(item)),
      };
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  readBySpec(
    spec: ISpecification,
    options: any,
    user: IUser,
  ): Promise<{ data: T[]; totalCount: number }> {
    return this.read(spec.criteria, options, user);
  }

  async update(id: string, data: T, user: IUser): Promise<void> {
    try {
      data.id = id;
      this.permissionService.valid('update', user);

      const item = this.toModel(data);

      castModel(item, 'update', user.permissions);
      this.checkValidUpdate(item, user.permissions);

      await this.hashCredentials(item);
      await this.repository.update(item, user);
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  async updatePartial(
    id: string,
    data: Partial<T>,
    user: IUser,
  ): Promise<void> {
    try {
      // Same object, now known to carry the id, turned into a model instance
      // so the field metadata is there for the validation below.
      const item = this.toModel(Object.assign(data, { id }));

      this.permissionService.valid('update', user);

      castModel(item, 'update', user.permissions);
      this.checkValidUpdatePartial(item, user.permissions);

      await this.hashCredentials(item);
      await this.repository.updatePartial(item, user);
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  async delete(id: string, user: IUser): Promise<void> {
    try {
      this.permissionService.valid('delete', user);

      await this.repository.delete(id, user);
    } catch (e) {
      this._logger.error(e);
      throw e;
    }
  }

  async uploadAttachment(
    data: {
      id: string;
      fileName: string;
      stream: Stream;
      mimeType: string;
      encoding: string;
    },
    options?: { streamCallback?: (stream: unknown) => void; start?: number },
  ): Promise<string> {
    if (!data.id) {
      data.id = GuidService.create();
    }
    let oldId: string | null = null;

    if (options?.start) {
      oldId = data.id;
      // The range stops before `end`, so this reads the first `start` bytes.
      const stream = await this.attachmentRepository.getStream(data.id, {
        start: 0,
        end: options.start,
      });

      const combinedStream = CombinedStream.create();
      combinedStream.append(stream);
      // The upload payload keeps the wide Stream type the repository accepts,
      // but what arrives here is the readable busboy hands over.
      combinedStream.append(data.stream as Readable);

      data.stream = combinedStream;
      data.id = GuidService.create();
    }

    await this.attachmentRepository.upload(data, options);

    if (oldId) await this.deleteAttachment(oldId);

    return data.id;
  }

  getAttachmentInfo(
    id: string,
  ): Promise<{ fileName: string; contentType: string; length: number } | null> {
    const cached = this._attachmentInfo.get(id);
    if (cached) return cached;

    const info = this.attachmentRepository.getInfo(id);
    this._attachmentInfo.set(id, info);
    // A miss or a failure is not kept: the file may be stored later.
    info.then(
      (found) => {
        if (!found) this._attachmentInfo.delete(id);
      },
      () => this._attachmentInfo.delete(id),
    );

    return info;
  }

  async getAttachmentStream(
    id: string,
    options?: { start: number; end?: number },
  ): Promise<Readable> {
    const stream = await this.attachmentRepository.getStream(id, options);
    // A failing stream means the remembered info may describe a file that
    // is gone, for example one deleted by another instance.
    stream.once('error', () => this._attachmentInfo.delete(id));

    return stream;
  }

  async deleteAttachment(id: string): Promise<void> {
    this._attachmentInfo.delete(id);

    try {
      await this.attachmentRepository.delete(id);
    } finally {
      // A lookup that started while the delete was running may have
      // remembered the file that is now gone.
      this._attachmentInfo.delete(id);
    }
  }

  /** Upload limits for the HTTP attachment route, from `SharedConfig` or the defaults. */
  getAttachmentLimits(): { maxBytes: number; maxFields: number } {
    return {
      maxBytes: this.config?.attachmentMaxBytes ?? DEFAULT_ATTACHMENT_MAX_BYTES,
      maxFields: this.config?.attachmentMaxFields ?? 0,
    };
  }

  async authorizeAttachment(
    operation: 'create' | 'read' | 'delete',
    id: string,
    user?: IUser,
  ): Promise<void> {
    if (
      !this.config?.attachmentPolicy ||
      (await this.config.attachmentPolicy({ operation, id, user })) !== true
    ) {
      throw new DomainForbiddenError('Attachment access denied');
    }
  }

  changes(criteria: { id?: string }): Observable<ItemChangedData> {
    return this.repository.changesByCriteria(criteria);
  }

  private async hashCredentials(item: Partial<T>): Promise<void> {
    // Any entity may carry credentials; the decorators, not T, say whether it does.
    const credentials = item as Partial<T> & WithCredentials;

    if (credentials.password) {
      credentials.password = await this.passwordHasher.hash(
        credentials.password,
      );
    }
    if (credentials.passwordConfirm) {
      delete credentials.passwordConfirm;
    }
  }

  /**
   * The hasher registered under `PASSWORD_HASHER` anywhere in the
   * application, the same one login verifies with; MD5 when there is none.
   */
  protected get passwordHasher(): IPasswordHasher {
    this._passwordHasher ??= this.resolvePasswordHasher();
    return this._passwordHasher;
  }

  private resolvePasswordHasher(): IPasswordHasher {
    try {
      const hasher = this.moduleRef?.get<IPasswordHasher>(PASSWORD_HASHER, {
        strict: false,
      });
      if (hasher) return hasher;
    } catch (e) {
      this._logger.debug(e instanceof Error ? e.message : String(e));
    }
    return new Md5PasswordHasher();
  }

  private withoutCredentials(item: T): T {
    // Removes the credential fields (password, passwordConfirm, authRefreshToken) from a copy,
    // so objects retained by a repository or passed to a bulk write are never mutated.
    const credentials: T & WithCredentials = Object.assign(
      Object.create(Object.getPrototypeOf(item)),
      item,
    );
    delete credentials.password;
    delete credentials.passwordConfirm;
    delete credentials.authRefreshToken;
    return credentials;
  }

  /**
   * Turns a plain request body into an instance of the configured model type so
   * that the model metadata used by castModel and getInvalidFields is available.
   * The instance keeps only the keys the payload carried, because a new instance
   * declares every field as an own key.
   */
  protected toModel<D extends Partial<T>>(data: D): D {
    const type = this.config?.type;

    if (!type || !data || data instanceof type) return data;

    const keys = Object.keys(data);
    const model = Object.assign(new type(), data);

    Object.keys(model)
      .filter((key) => !keys.some((payloadKey) => payloadKey === key))
      .forEach((key) => {
        delete model[key];
      });

    return model;
  }

  private checkValidCreate(item: T, permissions: Array<string>): void {
    const array = getInvalidFields(item, 'create', permissions);

    if (array.length) {
      throw new DomainValidationError('Required fields: ' + array.join(', '));
    }
  }

  private checkValidUpdate(item: T, permissions: Array<string>): void {
    const array = getInvalidFields(item, 'update', permissions);

    if (array.length) {
      throw new DomainValidationError('Required fields: ' + array.join(', '));
    }
  }

  private checkValidUpdatePartial(
    item: Partial<T>,
    permissions: Array<string>,
  ): void {
    if (!isModel(item)) return;

    const keys = Object.keys(item);
    const array = getInvalidFields(item, 'update', permissions)?.filter(
      (invalidField) => keys.some((key) => key === invalidField),
    );

    if (array.length) {
      throw new DomainValidationError('Required fields: ' + array.join(', '));
    }
  }
}
