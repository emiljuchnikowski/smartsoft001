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
});
