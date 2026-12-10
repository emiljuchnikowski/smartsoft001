import { IDomainEvent } from './domain-event';

/**
 * Base of an aggregate root: the one object through which data that must
 * stay consistent together is changed and saved. It holds the identity, the
 * version used for optimistic locking and the domain events recorded by the
 * methods of the aggregate.
 */
export abstract class AggregateRoot<TId = string> {
  private _domainEvents: IDomainEvent<TId>[] = [];

  /**
   * @param id Identity of the aggregate; it never changes.
   * @param version Version of the stored state this instance was built
   * from, `0` when it was never saved. The repository compares it on save
   * and stores the next one, so a saved instance has to be loaded again
   * before it is changed again.
   */
  constructor(
    readonly id: TId,
    readonly version = 0,
  ) {}

  /**
   * Hands over the events recorded since the last call and forgets them,
   * so every event is published once. Call it after the aggregate was saved.
   */
  pullDomainEvents(): IDomainEvent<TId>[] {
    const events = this._domainEvents;
    this._domainEvents = [];

    return events;
  }

  /**
   * Notes a fact for publication after the save. Call it from the method
   * that changed the state, once the change is made.
   */
  protected record(event: IDomainEvent<TId>): void {
    this._domainEvents.push(event);
  }
}
