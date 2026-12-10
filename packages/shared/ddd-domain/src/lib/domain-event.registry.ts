import { IDomainEvent } from './domain-event';

/** A class whose instances are domain events. */
export type DomainEventClass = new (...args: never[]) => IDomainEvent<unknown>;

/**
 * The classes of domain events by their stable type name, so that an event
 * that crossed a process boundary can be rebuilt as an instance of its class.
 *
 * The registry is static and belongs to one loaded copy of
 * `@smartsoft001/ddd-domain`. A project therefore needs exactly one copy of
 * the package: an event registered through a second copy is not found here.
 */
export class DomainEventRegistry {
  private static readonly classes = new Map<string, DomainEventClass>();

  /**
   * Remembers the class of a type. Registering the same class again does
   * nothing.
   *
   * @throws `Error` when another class is already registered under the type.
   */
  static register(type: string, eventClass: DomainEventClass): void {
    const registered = this.classes.get(type);
    if (registered && registered !== eventClass) {
      throw new Error(
        `Domain event type "${type}" is already registered by ${registered.name}`,
      );
    }

    this.classes.set(type, eventClass);
  }

  /** The class registered under the type, or `undefined` when there is none. */
  static get(type: string): DomainEventClass | undefined {
    return this.classes.get(type);
  }
}

/**
 * Registers the decorated class under `type`, which must equal the `name`
 * of its events: the name is the contract with every receiver, so renaming
 * the class does not change it.
 */
export function DomainEvent(type: string): ClassDecorator {
  return (target) => {
    DomainEventRegistry.register(type, target as unknown as DomainEventClass);
  };
}
