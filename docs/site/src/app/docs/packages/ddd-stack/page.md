---
title: '@smartsoft001/ddd-stack'
section: Packages
order: 4.5
package: '@smartsoft001/ddd-stack'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-stack'
    description: '@smartsoft001/ddd-stack installs the domain-driven design building blocks of the framework at one version.'
---

`@smartsoft001/ddd-stack` installs the domain-driven design building blocks of the framework at one version. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-stack
```

## What it is

It ships no code of its own, only pinned dependencies, so a service written with aggregates and domain events gets its building blocks with one command. The set is [`@smartsoft001/ddd-domain`](/docs/packages/ddd-domain), [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging), [`@smartsoft001/ddd-messaging-mongo`](/docs/packages/ddd-messaging-mongo), [`@smartsoft001/ddd-messaging-kafka`](/docs/packages/ddd-messaging-kafka) and [`@smartsoft001/ddd-messaging-rabbitmq`](/docs/packages/ddd-messaging-rabbitmq). The broker packages leave their clients, `@confluentinc/kafka-javascript` and `amqplib`, to the project, so the set brings no broker client a service does not use. A NestJS service installs it next to [`@smartsoft001/nestjs-stack`](/docs/packages/nestjs-stack), which brings `domain-core` with the domain errors and `AppExceptionFilter`.

## Usage

After installing, an aggregate extends the base class from the set:

{% snippet file="node/src/ddd-domain/order-aggregate.example.ts" region="usage" /%}

## API

None of its own. The package is a manifest with pinned dependencies, so what it brings is its whole interface:

| Package                                                                         |
| ------------------------------------------------------------------------------- |
| [`@smartsoft001/ddd-domain`](/docs/packages/ddd-domain)                         |
| [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging)                   |
| [`@smartsoft001/ddd-messaging-mongo`](/docs/packages/ddd-messaging-mongo)       |
| [`@smartsoft001/ddd-messaging-kafka`](/docs/packages/ddd-messaging-kafka)       |
| [`@smartsoft001/ddd-messaging-rabbitmq`](/docs/packages/ddd-messaging-rabbitmq) |

Every version is pinned exactly, so the set installs at one version and a release never leaves two of these packages on different ones.

## Related packages

[`@smartsoft001/ddd-domain`](/docs/packages/ddd-domain) documents the aggregate root, the domain events and the repository ports; [`@smartsoft001/nestjs-stack`](/docs/packages/nestjs-stack) the NestJS side of a service.
