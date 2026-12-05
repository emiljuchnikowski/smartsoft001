import { ISpecification } from './interfaces';

/**
 * A specification that holds the criteria it was created with. Use it as it
 * is for a one-off condition, or extend it to give a condition a name.
 */
export class BasicSpecification implements ISpecification {
  /**
   * Keeps `criteria` as given: the same object, not a copy.
   *
   * @param criteria - The condition, as a query object in the notation of
   * MongoDB filters, for example `{ status: 'finished' }`.
   */
  constructor(public readonly criteria: any) {}
}

/**
 * Joins specifications by copying their criteria into one flat object, which
 * `SpecificationService` from `@smartsoft001/utils` can still check when the
 * criteria use no operators. An entity has to meet all of them, except where
 * two specifications use the same top-level key: then only the later
 * condition counts. That includes operator keys, so merging two
 * `OrSpecification`s keeps only the second; `AndSpecification` keeps both.
 */
export class MergeSpecification extends BasicSpecification {
  /**
   * Copies the top-level keys of the criteria into a new object, one
   * specification after another.
   *
   * @param specs - The specifications to merge, in the order in which their
   * criteria are applied.
   */
  constructor(...specs: Array<ISpecification>) {
    let criteria = {};

    specs.forEach((spec) => {
      criteria = {
        ...criteria,
        ...spec.criteria,
      };
    });

    super(criteria);
  }
}

/**
 * Matches the entities that meet at least one of the given specifications:
 * their criteria are put under the `$or` operator. Only a repository can
 * evaluate the result, because `SpecificationService` from
 * `@smartsoft001/utils` does not read operators.
 */
export class OrSpecification extends BasicSpecification {
  /**
   * Lists the criteria of the given specifications, unchanged, under `$or`.
   *
   * @param spec - The alternatives.
   */
  constructor(...spec: Array<ISpecification>) {
    super({
      $or: spec.map((c) => c.criteria),
    });
  }
}

/**
 * Matches the entities that meet every given specification: their criteria
 * are put under the `$and` operator, so two conditions on the same key both
 * stay in force. Only a repository can evaluate the result, because
 * `SpecificationService` from `@smartsoft001/utils` does not read operators.
 */
export class AndSpecification extends BasicSpecification {
  /**
   * Lists the criteria of the given specifications, unchanged, under `$and`.
   *
   * @param spec - The specifications that all have to hold.
   */
  constructor(...spec: Array<ISpecification>) {
    super({
      $and: spec.map((c) => c.criteria),
    });
  }
}
