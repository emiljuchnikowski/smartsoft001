import { DomainEvent, IDomainEvent } from '@smartsoft001/ddd-domain';

import {
  deserializeDomainEvent,
  serializeDomainEvent,
} from './domain-event.serializer';

@DomainEvent('ParcelWeighed')
class ParcelWeighedEvent implements IDomainEvent {
  readonly name = 'ParcelWeighed';
  readonly occurredAt = new Date('2026-12-07T10:00:00.000Z');

  constructor(
    readonly aggregateId: string,
    readonly grams: number,
    readonly scale: string,
  ) {}
}

describe('ddd-messaging: domain event envelope', () => {
  it('carries type, aggregate id, time, source and the other fields as data', () => {
    const envelope = serializeDomainEvent(
      new ParcelWeighedEvent('p1', 1250, 'dock-2'),
      'parcels',
    );

    expect(envelope).toEqual({
      id: expect.any(String),
      type: 'ParcelWeighed',
      aggregateId: 'p1',
      occurredAt: '2026-12-07T10:00:00.000Z',
      source: 'parcels',
      data: { grams: 1250, scale: 'dock-2' },
    });
  });

  it('gives every envelope its own id', () => {
    const event = new ParcelWeighedEvent('p1', 1250, 'dock-2');

    expect(serializeDomainEvent(event, 'parcels').id).not.toBe(
      serializeDomainEvent(event, 'parcels').id,
    );
  });

  it('rebuilds an instance of the registered class with a Date', () => {
    const envelope = serializeDomainEvent(
      new ParcelWeighedEvent('p1', 1250, 'dock-2'),
      'parcels',
    );

    const event = deserializeDomainEvent(
      JSON.parse(JSON.stringify(envelope)),
    ) as ParcelWeighedEvent;

    expect(event).toBeInstanceOf(ParcelWeighedEvent);
    expect(event.occurredAt).toBeInstanceOf(Date);
    expect(event.occurredAt.toISOString()).toBe('2026-12-07T10:00:00.000Z');
    expect(event).toMatchObject({
      name: 'ParcelWeighed',
      aggregateId: 'p1',
      grams: 1250,
      scale: 'dock-2',
    });
  });

  it('answers undefined for an unknown type', () => {
    expect(
      deserializeDomainEvent({
        id: 'm1',
        type: 'ParcelVanished',
        aggregateId: 'p1',
        occurredAt: '2026-12-07T10:00:00.000Z',
        source: 'parcels',
        data: {},
      }),
    ).toBeUndefined();
  });
});
