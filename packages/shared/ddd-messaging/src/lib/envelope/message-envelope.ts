/**
 * A domain event as it travels through a broker. `type` is the stable name
 * of the event, `id` identifies this one message, so that a receiver can
 * tell a repeated delivery from a new event.
 */
export interface MessageEnvelope {
  id: string;
  type: string;
  aggregateId: string;
  occurredAt: string;
  source: string;
  data: Record<string, unknown>;
}
