// #region usage
import {
  DomainForbiddenError,
  DomainNotFoundError,
  DomainValidationError,
  DomainVersionConflictError,
} from '@smartsoft001/domain-core';
import { IUser } from '@smartsoft001/users';

/** Rejects a non positive amount. The NestJS filter maps this to HTTP 400. */
export function assertPositive(amount: number): void {
  if (amount <= 0) {
    throw new DomainValidationError('Amount has to be greater than zero');
  }
}

/**
 * Rejects a user that does not own the resource, identified by the username
 * stored on it. The NestJS filter maps this to HTTP 403.
 */
export function assertOwner(user: IUser, ownerId: string): void {
  if (user.username !== ownerId) {
    throw new DomainForbiddenError('Only the owner can change this resource');
  }
}

/**
 * Returns the order a repository found, or rejects an id that matches no
 * order. The NestJS filter maps this to HTTP 404.
 */
export function assertFound<T>(order: T | undefined, id: string): T {
  if (order === undefined) {
    throw new DomainNotFoundError(`Order not found: ${id}`);
  }

  return order;
}

/**
 * Rejects a save based on a version that is no longer the stored one, because
 * someone else saved the order in between. The NestJS filter maps this to
 * HTTP 409.
 */
export function assertVersion(expected: number, actual: number): void {
  if (expected !== actual) {
    throw new DomainVersionConflictError(
      `Order changed: expected version ${expected}, found ${actual}`,
    );
  }
}
// #endregion
