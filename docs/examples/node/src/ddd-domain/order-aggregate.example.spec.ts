import { DomainEventRegistry } from '@smartsoft001/ddd-domain';
import { DomainValidationError } from '@smartsoft001/domain-core';

import { Order, OrderPaidEvent } from './order-aggregate.example';

describe('docs-examples-node: order aggregate', () => {
  it('should record that the order was paid', () => {
    const order = new Order('o-1');

    order.pay(100);

    const events = order.pullDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(OrderPaidEvent);
    expect(events[0]).toMatchObject({
      name: 'orders.OrderPaid',
      aggregateId: 'o-1',
      amount: 100,
    });
  });

  it('should hand each recorded event out only once', () => {
    const order = new Order('o-1');
    order.pay(100);
    order.pullDomainEvents();

    expect(order.pullDomainEvents()).toEqual([]);
  });

  it('should register the event class under its type', () => {
    expect(DomainEventRegistry.get('orders.OrderPaid')).toBe(OrderPaidEvent);
  });

  it('should refuse a payment that is not positive and record nothing', () => {
    const order = new Order('o-1');

    expect(() => order.pay(0)).toThrow(DomainValidationError);
    expect(order.pullDomainEvents()).toEqual([]);
  });
});
