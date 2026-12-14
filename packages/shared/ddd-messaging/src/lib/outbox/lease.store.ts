/**
 * Leases that let one of several instances do a job: the holder renews its
 * lease while it works, and another instance takes over once it expires.
 */
export abstract class ILeaseStore {
  /**
   * Takes the lease, or renews it when `owner` already holds it.
   *
   * @returns `false` when another owner holds a lease that has not expired.
   */
  abstract acquire(
    name: string,
    owner: string,
    ttlMs: number,
  ): Promise<boolean>;

  /** Gives the lease up when `owner` holds it. */
  abstract release(name: string, owner: string): Promise<void>;
}

/** Leases in the memory of one process, for tests and local work. */
export class InMemoryLeaseStore extends ILeaseStore {
  private readonly leases = new Map<
    string,
    { owner: string; expiresAt: number }
  >();

  async acquire(name: string, owner: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const lease = this.leases.get(name);
    if (lease && lease.owner !== owner && lease.expiresAt > now) return false;

    this.leases.set(name, { owner, expiresAt: now + ttlMs });
    return true;
  }

  async release(name: string, owner: string): Promise<void> {
    if (this.leases.get(name)?.owner === owner) this.leases.delete(name);
  }
}
