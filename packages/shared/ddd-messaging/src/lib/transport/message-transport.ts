/** A message as it is handed to a broker. */
export interface TransportMessage {
  /** Messages with the same key keep their order. */
  key: string;
  value: string;
  headers: Record<string, string>;
}

/** A message as a broker hands it to a subscriber. */
export interface ReceivedMessage extends TransportMessage {
  topic: string;
}

/**
 * What a service reads. Every group gets each message of its topics once;
 * the transport takes a message as handled only when `onMessage` resolves,
 * and delivers it again when `onMessage` rejects.
 */
export interface TransportSubscription {
  topics: string[];
  groupId: string;
  onMessage(message: ReceivedMessage): Promise<void>;
}

/**
 * Port to a message broker. Each broker has its own adapter; the rest of
 * the messaging code knows only this contract.
 */
export abstract class IMessageTransport {
  /**
   * Hands the messages to the broker and resolves once the broker took them.
   *
   * @throws `PermanentTransportError` when the broker refuses the messages
   * for a reason that another attempt does not change; any other error is
   * worth another attempt.
   */
  abstract publish(topic: string, messages: TransportMessage[]): Promise<void>;

  abstract subscribe(subscription: TransportSubscription): Promise<void>;

  abstract close(): Promise<void>;
}

/** The broker refused a message, and sending it again will not help. */
export class PermanentTransportError extends Error {}

/**
 * Turns a message of a foreign format into a message object for the
 * handlers, with the id that identifies it.
 *
 * @returns `undefined` when the message is not meant for this service.
 */
export type MessageMapper = (
  message: ReceivedMessage,
) => { id: string; message: object } | undefined;
