import { AggregateRoot } from './aggregate-root';
import { IDomainEvent } from './domain-event';

class ParcelWeighedEvent implements IDomainEvent {
  readonly name = 'ParcelWeighed';
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly grams: number,
  ) {}
}

class Parcel extends AggregateRoot {
  weigh(grams: number): void {
    this.record(new ParcelWeighedEvent(this.id, grams));
  }
}

describe('ddd-domain: AggregateRoot', () => {
  it('starts at version 0 when it was never saved', () => {
    expect(new Parcel('p1').version).toBe(0);
  });

  it('keeps the id and the version it was loaded with', () => {
    const parcel = new Parcel('p1', 3);

    expect(parcel.id).toBe('p1');
    expect(parcel.version).toBe(3);
  });

  it('keeps its version when it records an event', () => {
    const parcel = new Parcel('p1', 3);

    parcel.weigh(100);

    expect(parcel.version).toBe(3);
  });

  it('has no events before anything happened', () => {
    expect(new Parcel('p1').pullDomainEvents()).toEqual([]);
  });

  it('returns the recorded events in the order they happened', () => {
    const parcel = new Parcel('p1');

    parcel.weigh(100);
    parcel.weigh(250);

    expect(parcel.pullDomainEvents()).toMatchObject([
      { name: 'ParcelWeighed', aggregateId: 'p1', grams: 100 },
      { name: 'ParcelWeighed', aggregateId: 'p1', grams: 250 },
    ]);
  });

  it('returns every recorded event only once', () => {
    const parcel = new Parcel('p1');
    parcel.weigh(100);

    const first = parcel.pullDomainEvents();
    parcel.weigh(250);
    const second = parcel.pullDomainEvents();

    expect(first).toMatchObject([{ grams: 100 }]);
    expect(second).toMatchObject([{ grams: 250 }]);
    expect(parcel.pullDomainEvents()).toEqual([]);
  });

  it('keeps the events of one aggregate apart from another', () => {
    const first = new Parcel('p1');
    const second = new Parcel('p2');

    first.weigh(100);
    second.weigh(250);

    expect(first.pullDomainEvents()).toMatchObject([
      { aggregateId: 'p1', grams: 100 },
    ]);
    expect(second.pullDomainEvents()).toMatchObject([
      { aggregateId: 'p2', grams: 250 },
    ]);
  });
});
