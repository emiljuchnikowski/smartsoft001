---
title: Introduction
section: Getting started
order: 1
nextjs:
  metadata:
    title: Introduction
    description: What the smartsoft001 framework is, which packages it publishes and how they are layered.
---

smartsoft001 is an Nx monorepo that publishes 33 `@smartsoft001/*` libraries, and seven meta packages that install them in sets: the models, UI components and backend building blocks shared by Angular, React and NestJS projects. {% .lead %}

---

## What the framework is

The packages are consumed one at a time. There is no application shell to adopt and no runtime to boot: a project installs the libraries it needs, and each of them does one job. The shared libraries cover data models, domain patterns, utilities, the UI for Angular and for React, NestJS wiring, MongoDB access, users and third-party integrations. On top of them sit three feature families, crud, auth and trans, which turn those building blocks into complete features.

The repository also ships Claude Code plugins, `smart-core` with `smart-angular` or `smart-react` for the frontend framework, whose skills automate the repository conventions, from scaffolding a workspace to running the review and release flows.

## Package families

| Family       | Packages                                                                                                                                                    | What it covers                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared       | `angular`, `react`, `models`, `domain-core`, `ddd-domain`, `ddd-messaging`, `ddd-messaging-mongo`, `ddd-messaging-kafka`, `ddd-messaging-rabbitmq`, `utils` | UI components built on Tailwind for Angular and for React, model decorators and metadata readers, repository patterns and `IEntity`, the aggregate root and domain events for DDD, and validation helpers. |
| Backend      | `nestjs`, `mongo`, `users`                                                                                                                                  | The NestJS `SharedModule`, the JWT strategy and permission service, MongoDB access and the user entity definitions.                                                                                        |
| Payments     | `paypal`, `payu`, `paynow`, `revolut`                                                                                                                       | Payment provider integrations behind one shape of service.                                                                                                                                                 |
| Integrations | `fb`, `google`                                                                                                                                              | Facebook and Google clients.                                                                                                                                                                               |
| crud         | `crud-domain`, `crud-shell-nestjs`, `crud-shell-angular`, `crud-shell-react`, `crud-shell-dtos`, `crud-shell-app-services`                                  | Metadata-driven data management: generic REST endpoints on the backend and generated list and item pages on the frontend, in Angular or React.                                                             |
| auth         | `auth-domain`, `auth-shell-nestjs`, `auth-shell-dtos`, `auth-shell-app-services`                                                                            | Authentication, tokens and the contracts around them.                                                                                                                                                      |
| trans        | `trans-domain`, `trans-shell-nestjs`, `trans-shell-dtos-services`, `trans-shell-app-services`                                                               | Payment transactions: create, refresh and refund across PayU, PayPal, Paynow and Revolut, with provider webhooks.                                                                                          |

## The domain and shell split

Every feature family is cut the same way. The `<family>-domain` package holds the entities and the business rules and depends on no framework, so it can be read and tested on its own. The `<family>-shell-*` packages adapt that domain to a runtime. `shell-nestjs` is the backend adapter, `shell-dtos` holds the contracts the two sides agree on, and `shell-app-services` is the glue that wires them together. `shell-angular` and `shell-react` are the frontend adapters, one per UI framework, and crud is the only family that ships them today. When you install a family you usually take the domain, the dtos and the shell for the runtime you are on.

{% callout type="note" title="The samples are executed, not written" %}
Every code sample in these docs is cut from a file in the repository that is compiled, linted and tested in CI, and the installation commands are run against the packages published on npm before each deploy. A sample cannot drift from the packages, because the build fails first.
{% /callout %}

## Where next

- [Installation](/docs/installation) adds the packages to a workspace and shows the minimum Angular, React and NestJS wiring.
- [Example application](/docs/example-app) walks through the smallest application that uses the framework end to end and shows how to run it.
- [Architecture](/docs/architecture) explains the layers and follows one entity from its decorators to a working screen.
- [CRUD](/docs/crud/overview) documents the family that generates the screens and the endpoints from one model.
- [Components](/docs/components) documents every `smart-*` UI component with its API, an executed usage example and the live Storybook story.
- [Skills](/docs/skills) describes the Claude Code plugins `smart-core`, `smart-angular` and `smart-react`: their hooks, the skills you can invoke and the components agents.
- [Packages](/docs/packages) documents each library on its own page.
