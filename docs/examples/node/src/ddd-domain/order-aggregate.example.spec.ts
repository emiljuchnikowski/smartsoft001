import { DomainEventRegistry } from '@smartsoft001/ddd-domain';
import { DomainValidationError } from '@smartsoft001/domain-core';

import { Order, OrderPaidEvent } from './order-aggregate.example';

describe('docs-examples-node: order aggregate', () => {
  it('should place an order that waits for its payment', () => {
    const order = Order.place({ id: 'o-1', total: 100 });

    expect(order.id).toBe('o-1');
    expect(order.total).toBe(100);
    expect(order.status).toBe('placed');
    expect(order.version).toBe(0);
    expect(order.pullDomainEvents()).toEqual([]);
  });

  it('should rebuild a stored order from its whole state', () => {
    const order = new Order({
      id: 'o-1',
      total: 100,
      status: 'paid',
      version: 3,
    });

    expect(order.status).toBe('paid');
    expect(order.version).toBe(3);
    expect(() => order.pay(100)).toThrow(DomainValidationError);
  });

  it('should mark the order as paid and record the payment', () => {
    const order = Order.place({ id: 'o-1', total: 100 });

    order.pay(100);

    const events = order.pullDomainEvents();
    expect(order.status).toBe('paid');
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(OrderPaidEvent);
    expect(events[0]).toMatchObject({
      name: 'orders.OrderPaid',
      aggregateId: 'o-1',
      amount: 100,
      occurredAt: expect.any(Date),
    });
  });

  it('should hand each recorded event out only once', () => {
    const order = Order.place({ id: 'o-1', total: 100 });
    order.pay(100);
    order.pullDomainEvents();

    expect(order.pullDomainEvents()).toEqual([]);
  });

  it('should register the event class under its type', () => {
    expect(DomainEventRegistry.get('orders.OrderPaid')).toBe(OrderPaidEvent);
  });

  it('should refuse a second payment, change nothing and record nothing', () => {
    const order = Order.place({ id: 'o-1', total: 100 });
    order.pay(100);
    order.pullDomainEvents();

    expect(() => order.pay(100)).toThrow(DomainValidationError);
    expect(order.status).toBe('paid');
    expect(order.pullDomainEvents()).toEqual([]);
  });

  it('should refuse an amount that is not the total, change nothing and record nothing', () => {
    const order = Order.place({ id: 'o-1', total: 100 });

    expect(() => order.pay(99)).toThrow(DomainValidationError);
    expect(order.status).toBe('placed');
    expect(order.pullDomainEvents()).toEqual([]);
  });
});
