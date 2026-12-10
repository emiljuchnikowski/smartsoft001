/**
 * The broker URL from `RABBITMQ_URL`; `undefined` when it is not set, and
 * then the tests that need a broker are skipped.
 */
export function rabbitMqUrlFromEnv(): string | undefined {
  return process.env['RABBITMQ_URL'] || undefined;
}

/**
 * A call to the management API of the broker behind `amqpUrl`, with the
 * user of that URL (`RABBITMQ_MANAGEMENT_URL` overrides the address).
 */
async function management(
  amqpUrl: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  const { hostname, username, password } = new URL(amqpUrl);
  const api =
    process.env['RABBITMQ_MANAGEMENT_URL'] ?? `http://${hostname}:15672`;
  const credentials = `${decodeURIComponent(username || 'guest')}:${decodeURIComponent(password || 'guest')}`;

  return fetch(`${api}/api${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/**
 * Closes the client connections named `connectionName`, as a broker restart
 * would. The management API lists a new connection only after its next
 * statistics round (about 5 s).
 *
 * @returns how many connections it closed.
 */
export async function closeRabbitMqConnections(
  amqpUrl: string,
  connectionName: string,
): Promise<number> {
  const response = await management(amqpUrl, '/connections');
  const connections = (await response.json()) as Array<{
    name: string;
    user_provided_name?: string;
  }>;
  const ours = connections.filter(
    (connection) => connection.user_provided_name === connectionName,
  );

  for (const { name } of ours) {
    await management(amqpUrl, `/connections/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
  }
  return ours.length;
}

/**
 * Creates a user of the default virtual host who may configure and read
 * everything but write only where `write` (a regular expression) allows.
 *
 * @returns the URL of the broker for that user.
 */
export async function createRabbitMqUser(
  amqpUrl: string,
  name: string,
  write: string,
): Promise<string> {
  const password = `${name}-password`;
  await management(amqpUrl, `/users/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { password, tags: '' },
  });
  await management(amqpUrl, `/permissions/%2F/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { configure: '.*', write, read: '.*' },
  });

  const url = new URL(amqpUrl);
  url.username = name;
  url.password = password;
  return url.toString();
}

/** Deletes a user, such as one `createRabbitMqUser` made. */
export async function deleteRabbitMqUser(
  amqpUrl: string,
  name: string,
): Promise<void> {
  await management(amqpUrl, `/users/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}
