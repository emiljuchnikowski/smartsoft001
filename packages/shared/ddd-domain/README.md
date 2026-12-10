# @smartsoft001/ddd-domain

Base classes for domain-driven design in plain TypeScript: an aggregate root that records domain events, a registry of event types, and the two ports a command handler uses to load and save an aggregate.

```bash
npm install @smartsoft001/ddd-domain
```

The package has no dependencies and imports nothing from NestJS, so an aggregate, its events and its ports stay free of the web and messaging layers.

## What it is

An aggregate extends `AggregateRoot`. Its methods check the rules, change the state and record what happened with `record(event)`. The command handler loads the aggregate through a port that extends `IGetAggregateByIdRepository`, calls one of its methods, saves it through a port that extends `ISaveAggregateRepository`, and only then publishes the events it takes from `pullDomainEvents()`.

Every event class carries a stable type name, given with the `@DomainEvent('<module>.<Event>')` decorator and repeated in its `name` field. `DomainEventRegistry` maps the name back to the class, so an event that left the process can be rebuilt as an instance of its class.

The registry is static and belongs to one loaded copy of this package, so a project needs exactly one copy of it.

## API

| Export                                      | Kind           | Description                                                                                                                       |
| ------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `AggregateRoot<TId>`                        | Abstract class | `id`, `version` (the stored version the repository passes in when it loads the aggregate; a saved instance is loaded again before the next change), `pullDomainEvents()` and the protected `record(event)`.                                  |
| `IDomainEvent<TAggregateId>`                | Interface      | `name`, `aggregateId` and `occurredAt` of a domain event.                                                                         |
| `DomainEvent(type)`                         | Decorator      | Registers the decorated event class under `type`.                                                                                 |
| `DomainEventRegistry`                       | Class          | Static `register(type, eventClass)` and `get(type)`. Registering another class under a taken type throws.                         |
| `DomainEventClass`                          | Type           | A class whose instances are domain events.                                                                                        |
| `IGetAggregateByIdRepository<TAggregate, TId>` | Abstract class | Port with `getById(id)`, which resolves to the aggregate or `null`.                                                           |
| `ISaveAggregateRepository<TAggregate, TId>` | Abstract class | Port with `save(aggregate)`, which stores the next version or throws `DomainVersionConflictError` from `@smartsoft001/domain-core`. |

## Related packages

- [@smartsoft001/domain-core](https://www.npmjs.com/package/@smartsoft001/domain-core) holds `DomainNotFoundError` and `DomainVersionConflictError`, which `AppExceptionFilter` from [@smartsoft001/nestjs](https://www.npmjs.com/package/@smartsoft001/nestjs) answers with 404 and 409.
- [@smartsoft001/ddd-stack](https://www.npmjs.com/package/@smartsoft001/ddd-stack) installs this package together with the rest of the DDD set at one version.

The full documentation is at https://framework.smartflow.biz.pl/docs/packages/ddd-domain/.
