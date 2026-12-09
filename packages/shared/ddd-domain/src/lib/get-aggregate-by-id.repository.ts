import { AggregateRoot } from './aggregate-root';

/**
 * Port that loads one whole aggregate. A module declares its own port by
 * extending this one, and the shell binds the implementation.
 */
export abstract class IGetAggregateByIdRepository<
  TAggregate extends AggregateRoot<TId>,
  TId = string,
> {
  /**
   * Loads the aggregate together with its current version.
   *
   * @returns The aggregate, or `null` when there is none with this id.
   */
  abstract getById(id: TId): Promise<TAggregate | null>;
}
