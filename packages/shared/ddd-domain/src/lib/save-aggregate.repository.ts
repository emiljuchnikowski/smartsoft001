import { AggregateRoot } from './aggregate-root';

/**
 * Port that stores one whole aggregate. A module declares its own port by
 * extending this one, and the shell binds the implementation.
 */
export abstract class ISaveAggregateRepository<
  TAggregate extends AggregateRoot<TId>,
  TId = string,
> {
  /**
   * Stores the whole aggregate as the next version, provided nobody saved
   * it since this instance was loaded.
   *
   * @throws `DomainVersionConflictError` from `@smartsoft001/domain-core`
   * when the stored version differs from `aggregate.version`; nothing is
   * stored then.
   */
  abstract save(aggregate: TAggregate): Promise<void>;
}
