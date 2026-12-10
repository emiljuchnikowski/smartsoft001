/**
 * A fact that already happened to one aggregate, named in the past tense.
 * An event carries ids and data, never the aggregate itself.
 */
export interface IDomainEvent<TAggregateId = string> {
  /**
   * Stable name of the fact. It stays the same when the class is renamed,
   * so it can identify the event outside the process.
   */
  readonly name: string;

  /** Id of the aggregate that recorded the event. */
  readonly aggregateId: TAggregateId;

  /** Moment the aggregate recorded the event. */
  readonly occurredAt: Date;
}
