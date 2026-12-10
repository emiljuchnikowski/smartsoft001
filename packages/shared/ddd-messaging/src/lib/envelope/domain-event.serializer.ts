import { DomainEventRegistry, IDomainEvent } from '@smartsoft001/ddd-domain';

import { randomUUID } from 'node:crypto';

import { MessageEnvelope } from './message-envelope';

// Fields every event has; the envelope carries them outside `data`.
const ENVELOPE_FIELDS = new Set(['name', 'aggregateId', 'occurredAt']);

/**
 * Puts a domain event into an envelope with a new message id. `data` holds
 * the other own fields of the event.
 */
export function serializeDomainEvent(
  event: IDomainEvent<unknown>,
  source: string,
): MessageEnvelope {
  const data: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(event)) {
    if (!ENVELOPE_FIELDS.has(field)) data[field] = value;
  }

  return {
    id: randomUUID(),
    type: event.name,
    aggregateId: String(event.aggregateId),
    occurredAt: event.occurredAt.toISOString(),
    source,
    data,
  };
}

/**
 * Rebuilds the event as an instance of the class registered under its type,
 * so that handlers matched by class receive it.
 *
 * @returns The event, or `undefined` when no class has this type.
 */
export function deserializeDomainEvent(
  envelope: MessageEnvelope,
): IDomainEvent<unknown> | undefined {
  const eventClass = DomainEventRegistry.get(envelope.type);
  if (!eventClass) return undefined;

  return Object.assign(Object.create(eventClass.prototype), envelope.data, {
    name: envelope.type,
    aggregateId: envelope.aggregateId,
    occurredAt: new Date(envelope.occurredAt),
  });
}
