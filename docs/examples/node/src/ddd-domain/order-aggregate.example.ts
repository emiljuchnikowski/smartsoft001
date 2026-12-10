// #region usage
import {
  AggregateRoot,
  DomainEvent,
  IDomainEvent,
} from '@smartsoft001/ddd-domain';
import { DomainValidationError } from '@smartsoft001/domain-core';

/**
 * Recorded when an order is paid. The type in the decorator and in `name` is
 * the contract with every receiver of the event.
 */
@DomainEvent('orders.OrderPaid')
export class OrderPaidEvent implements IDomainEvent {
  readonly name = 'orders.OrderPaid';

  constructor(
    readonly aggregateId: string,
    readonly amount: number,
    readonly occurredAt: Date,
  ) {}
}

/** An order that checks its own rules and records what happened. */
export class Order extends AggregateRoot {
  /** Rejects an amount that is not positive, otherwise records the payment. */
  pay(amount: number): void {
    if (amount <= 0) {
      throw new DomainValidationError('Amount has to be greater than zero');
    }

    this.record(new OrderPaidEvent(this.id, amount, new Date()));
  }
}
// #endregion
