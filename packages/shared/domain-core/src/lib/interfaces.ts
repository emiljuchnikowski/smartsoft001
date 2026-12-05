/**
 * An object that a repository stores and finds again by its `id`.
 *
 * @template T - Type of the identifier. The repositories of this package
 * store `IEntity<string>`.
 */
export interface IEntity<T> {
  /** Identifier, unique among the entities of one repository. */
  id: T;
}

/**
 * A postal address split into its parts: the value of a model field of type
 * `FieldType.address`.
 */
export interface IAddress {
  /** City, town or village. */
  city: string;
  /** Street name, without the building number. */
  street: string;
  /** Number of the building. Text, because it can contain a letter (`12A`). */
  buildingNumber: string;
  /**
   * Number of the flat in the building; missing or an empty string when the
   * address has none.
   */
  flatNumber?: string;
  /**
   * Postal code in the Polish format `NN-NNN`, for example `00-950`. The
   * forms of the framework accept no other.
   */
  zipCode: string;
}

/**
 * A period of whole days: the value of a model field of type
 * `FieldType.dateRange`.
 */
export interface IDateRange {
  /** First day of the period, as `YYYY-MM-DD`. */
  start: `${string}-${string}-${string}`;
  /** Last day of the period, as `YYYY-MM-DD`. */
  end: `${string}-${string}-${string}`;
}

/**
 * Creates objects of one kind, so that the rules of creating them are written
 * once and not in every place that needs a new object.
 *
 * @template T - Type of the created object.
 * @template TConfig - What `create` needs from the caller to build the
 * object.
 */
export interface IFactory<T, TConfig> {
  /**
   * Builds a new object from `config`.
   *
   * @throws {DomainValidationError} When the object cannot be created from
   * `config`.
   */
  create(config: NonNullable<TConfig>): Promise<T>;
}

// Re-exported so that code using specifications does not have to import
// `@smartsoft001/models`.
export type { ISpecification } from '@smartsoft001/models';
