/** The message a handler runs for, as the broker delivered it. */
export interface MessageContext {
  /** The id of the message: an idempotency key for effects outside the database. */
  id: string;
  topic: string;
}

/** A reaction to a message that has to happen once. */
export interface IMessageHandler<T> {
  handle(message: T, context: MessageContext): Promise<void>;
}

/** A class whose instances are the messages a handler receives. */
export type MessageClass = abstract new (...args: never[]) => object;

/** What `@OnMessage` stores on a handler class. */
export interface OnMessageMetadata {
  /** The class of the messages the handler receives. */
  messageClass: MessageClass;
  /** The stable id of the handler in the inbox. */
  id: string;
}

/** The metadata key under which `@OnMessage` stores `OnMessageMetadata`. */
export const ON_MESSAGE_METADATA = 'ddd:onMessage';

/**
 * Marks a provider as a handler of messages of `messageClass` that come
 * from the broker. The consumer waits for it, runs it in a unit of work
 * together with its inbox entry and runs it once per message.
 *
 * @param options.id - The id of the handler in the inbox; defaults to the
 * class name. A new id means a new record, so keep it when renaming.
 */
export function OnMessage(
  messageClass: MessageClass,
  options: { id?: string } = {},
): ClassDecorator {
  return (target) => {
    const metadata: OnMessageMetadata = {
      messageClass,
      id: options.id ?? target.name,
    };
    Reflect.defineMetadata(ON_MESSAGE_METADATA, metadata, target);
  };
}
