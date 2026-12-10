/**
 * Signals that data breaks a rule of the domain. An application that
 * registers `AppExceptionFilter` from `@smartsoft001/nestjs` responds to it
 * with HTTP 400 and the message; without the filter NestJS responds with 500.
 */
export class DomainValidationError extends Error {
  /**
   * Always `DomainValidationError`, also on an instance of a subclass.
   * `AppExceptionFilter` recognises the error by comparing this property with
   * the class and not by `instanceof`, so a subclass must not override it,
   * and the code that throws and the filter have to load the same copy of
   * this package.
   */
  type = DomainValidationError;

  /**
   * Creates the error with a message that the client will see.
   *
   * @param msg - What is wrong with the data. `AppExceptionFilter` sends it
   * to the client as `details` in the response body.
   */
  constructor(msg: string) {
    super(msg);
  }
}

/**
 * Signals that the acting user may not perform the operation. An application
 * that registers `AppExceptionFilter` from `@smartsoft001/nestjs` responds to
 * it with HTTP 403 and the message; without the filter NestJS responds with
 * 500.
 */
export class DomainForbiddenError extends Error {
  /**
   * Always `DomainForbiddenError`, also on an instance of a subclass.
   * `AppExceptionFilter` recognises the error by comparing this property with
   * the class and not by `instanceof`, so a subclass must not override it,
   * and the code that throws and the filter have to load the same copy of
   * this package.
   */
  type = DomainForbiddenError;

  /**
   * Creates the error with a message that the client will see.
   *
   * @param msg - Why the operation is refused. `AppExceptionFilter` sends it
   * to the client as `details` in the response body.
   */
  constructor(msg: string) {
    super(msg);
  }
}

/**
 * Signals that the thing a use case was asked to work on does not exist. An
 * application that registers `AppExceptionFilter` from `@smartsoft001/nestjs`
 * responds to it with HTTP 404 and the message; without the filter NestJS
 * responds with 500.
 */
export class DomainNotFoundError extends Error {
  /**
   * Always `DomainNotFoundError`, also on an instance of a subclass.
   * `AppExceptionFilter` recognises the error by comparing this property with
   * the class and not by `instanceof`, so a subclass must not override it,
   * and the code that throws and the filter have to load the same copy of
   * this package.
   */
  type = DomainNotFoundError;

  /**
   * Creates the error with a message that the client will see.
   *
   * @param msg - What was not found. `AppExceptionFilter` sends it to the
   * client as `details` in the response body.
   */
  constructor(msg: string) {
    super(msg);
  }
}

/**
 * Signals that someone else saved the aggregate after this instance was
 * loaded, so the save was refused. An application that registers
 * `AppExceptionFilter` from `@smartsoft001/nestjs` responds to it with HTTP
 * 409 and the message; without the filter NestJS responds with 500.
 */
export class DomainVersionConflictError extends Error {
  /**
   * Always `DomainVersionConflictError`, also on an instance of a subclass.
   * `AppExceptionFilter` recognises the error by comparing this property with
   * the class and not by `instanceof`, so a subclass must not override it,
   * and the code that throws and the filter have to load the same copy of
   * this package.
   */
  type = DomainVersionConflictError;

  /**
   * Creates the error with a message that the client will see.
   *
   * @param msg - Which change was refused. `AppExceptionFilter` sends it to
   * the client as `details` in the response body.
   */
  constructor(msg: string) {
    super(msg);
  }
}
