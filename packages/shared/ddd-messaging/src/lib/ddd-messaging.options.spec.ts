import { defaultTopicFor } from './ddd-messaging.options';

describe('ddd-messaging: defaultTopicFor', () => {
  it('takes the module from the text before the first dot', () => {
    expect(defaultTopicFor('orders.OrderPaid')).toBe('orders');
    expect(defaultTopicFor('orders.v2.OrderPaid')).toBe('orders');
  });

  it.each(['OrderPaid', '.OrderPaid', ''])(
    'refuses the type "%s", which has no module prefix',
    (type) => {
      expect(() => defaultTopicFor(type)).toThrow(
        `Event type "${type}" has no module prefix`,
      );
    },
  );

  it.each([
    ' .OrderPaid',
    'Orders/x.Paid',
    'Orders.OrderPaid',
    '1orders.OrderPaid',
    'order_items.ItemAdded',
  ])('refuses %p, whose prefix is not a module name', (type) => {
    expect(() => defaultTopicFor(type)).toThrow('is not a module name');
  });

  it.each([
    ['orders.OrderPaid', 'orders'],
    ['order-items.ItemAdded', 'order-items'],
    ['payments2.PaymentReceived', 'payments2'],
  ])('gives %p the topic %p', (type, topic) => {
    expect(defaultTopicFor(type)).toBe(topic);
  });
});
