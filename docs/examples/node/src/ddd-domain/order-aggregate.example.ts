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
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly amount: number,
  ) {}
}

export type OrderStatus = 'placed' | 'paid';

/** An order that checks its own rules and records what happened. */
export class Order extends AggregateRoot {
  readonly total: number;
  private _status: OrderStatus;

  /**
   * Rebuilds an order from its whole state, as a repository does. No field is
   * optional, so a field the repository forgets does not compile.
   */
  constructor(state: {
    id: string;
    total: number;
    status: OrderStatus;
    version: number;
  }) {
    super(state.id, state.version);

    this.total = state.total;
    this._status = state.status;
  }

  /** Places a new order, which waits for its payment. */
  static place(data: { id: string; total: number }): Order {
    return new Order({
      id: data.id,
      total: data.total,
      status: 'placed',
      version: 0,
    });
  }

  get status(): OrderStatus {
    return this._status;
  }

  /**
   * Marks the order as paid and records the payment. Every rule is checked
   * before the state changes, so a refused payment leaves the order as it was.
   */
  pay(amount: number): void {
    if (this._status !== 'placed') {
      throw new DomainValidationError(
        `Order cannot be paid when it is ${this._status}`,
      );
    }

    if (amount !== this.total) {
      throw new DomainValidationError(
        `Paid amount ${amount} differs from the order total ${this.total}`,
      );
    }

    this._status = 'paid';
    this.record(new OrderPaidEvent(this.id, amount));
  }
}
// #endregion
