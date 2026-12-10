import { IDomainEvent } from './domain-event';
import { DomainEvent, DomainEventRegistry } from './domain-event.registry';

@DomainEvent('ParcelLabelled')
class ParcelLabelledEvent implements IDomainEvent {
  readonly name = 'ParcelLabelled';
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly label: string,
  ) {}
}

describe('ddd-domain: DomainEventRegistry', () => {
  it('returns the class registered under a type', () => {
    expect(DomainEventRegistry.get('ParcelLabelled')).toBe(ParcelLabelledEvent);
  });

  it('answers undefined for an unknown type', () => {
    expect(DomainEventRegistry.get('ParcelLost')).toBeUndefined();
  });

  it('accepts the same class twice', () => {
    expect(() =>
      DomainEventRegistry.register('ParcelLabelled', ParcelLabelledEvent),
    ).not.toThrow();
    expect(DomainEventRegistry.get('ParcelLabelled')).toBe(ParcelLabelledEvent);
  });

  it('refuses a second class under a taken type', () => {
    class OtherEvent implements IDomainEvent {
      readonly name = 'ParcelLabelled';
      readonly occurredAt = new Date();

      constructor(readonly aggregateId: string) {}
    }

    expect(() =>
      DomainEventRegistry.register('ParcelLabelled', OtherEvent),
    ).toThrow('Domain event type "ParcelLabelled" is already registered');
  });
});
