---
title: '@smartsoft001/ddd-domain'
section: Packages
order: 6.5
package: '@smartsoft001/ddd-domain'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-domain'
    description: 'Base classes for domain-driven design in plain TypeScript: an aggregate root that records domain events, a registry of event types and the ports that load and save an aggregate.'
---

Base classes for domain-driven design in plain TypeScript: an aggregate root that records domain events, a registry of event types and the ports that load and save an aggregate. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-domain
```

The package has no dependencies. The errors a use case throws when an aggregate is missing or was saved by someone else, `DomainNotFoundError` and `DomainVersionConflictError`, live in [`@smartsoft001/domain-core`](/docs/packages/domain-core).

## What it is

An aggregate keeps the rules of one consistent piece of the domain. It extends `AggregateRoot`, changes its state only in its own methods and records what happened with `record(event)`. A command handler loads it through a port that extends `IGetAggregateByIdRepository`, calls one of its methods, saves it through a port that extends `ISaveAggregateRepository`, and publishes the events from `pullDomainEvents()` only after the save. The save compares versions, so of two commands that loaded the same aggregate only the first stores its change; the second gets `DomainVersionConflictError`.

Every event class has a stable type, given with `@DomainEvent('<module>.<Event>')` and repeated in its `name` field. `DomainEventRegistry` maps the type back to the class, which is how a receiver rebuilds an event that left the process. The registry is static and belongs to one loaded copy of the package, so a project keeps exactly one copy of it.

Nothing here imports NestJS, so an aggregate, its events and its ports stay plain classes.

## Usage

An order checks its rules, changes its state and only then records that it was paid. `Order.place` creates a new order, and the constructor takes the whole state, which is how a repository rebuilds a stored one. The event class is registered under its type by the decorator.

{% snippet file="node/src/ddd-domain/order-aggregate.example.ts" region="usage" /%}

The spec pays the order and takes the recorded event once: a second `pullDomainEvents()` returns nothing. It also checks that the registry finds `OrderPaidEvent` under `orders.OrderPaid`, and that a second payment and an amount that is not the order total each throw `DomainValidationError`, leave the order as it was and record nothing.

## API

### Aggregate

| Export                        | Kind           | Description                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AggregateRoot<TId = string>` | Abstract class | Constructor `(id, version = 0)`. `pullDomainEvents()` returns the events recorded since the last call and empties the list; the protected `record(event)` adds one. `version` is the stored version the repository passes to the constructor when it loads the aggregate; it does not change on save, so a saved instance is loaded again before the next change. |

### Domain events

| Export                                | Kind      | Description                                                                                                   |
| ------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| `IDomainEvent<TAggregateId = string>` | Interface | `name`, `aggregateId` and `occurredAt`, all read-only.                                                        |
| `DomainEvent(type)`                   | Decorator | Registers the decorated class under `type`.                                                                   |
| `DomainEventRegistry`                 | Class     | Static `register(type, eventClass)` and `get(type)`. Registering a different class under a taken type throws. |
| `DomainEventClass`                    | Type      | A class whose instances are domain events.                                                                    |

### Repository ports

| Export                                                  | Kind           | Description                                                                                                                             |
| ------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `IGetAggregateByIdRepository<TAggregate, TId = string>` | Abstract class | `getById(id)` resolves to the aggregate or `null`.                                                                                      |
| `ISaveAggregateRepository<TAggregate, TId = string>`    | Abstract class | `save(aggregate)` stores the next version, or throws `DomainVersionConflictError` when someone saved the aggregate after it was loaded. |

## Related packages

- [`@smartsoft001/domain-core`](/docs/packages/domain-core) holds `DomainNotFoundError` and `DomainVersionConflictError`.
- [`@smartsoft001/nestjs`](/docs/packages/nestjs) answers those errors with 404 and 409 through `AppExceptionFilter`.
- [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) installs this package with the rest of the DDD set at one version.
