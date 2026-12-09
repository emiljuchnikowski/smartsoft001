import { DomainNotFoundError, DomainVersionConflictError } from './errors';

describe('shared-domain-core: not found and version conflict errors', () => {
  it.each([
    ['DomainNotFoundError', DomainNotFoundError],
    ['DomainVersionConflictError', DomainVersionConflictError],
  ])('%s is an Error with its message and its own type', (_, errorType) => {
    const error = new errorType('Order o1 is gone');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(errorType);
    expect(error.message).toBe('Order o1 is gone');
    expect(error.type).toBe(errorType);
  });

  it('tells one error from the other', () => {
    expect(new DomainNotFoundError('gone')).not.toBeInstanceOf(
      DomainVersionConflictError,
    );
  });

  it('keeps the type of the base class on a subclass', () => {
    class OrderNotFoundError extends DomainNotFoundError {}
    class StaleOrderError extends DomainVersionConflictError {}

    expect(new OrderNotFoundError('Order o1 is gone').type).toBe(
      DomainNotFoundError,
    );
    expect(new StaleOrderError('Order o1 changed').type).toBe(
      DomainVersionConflictError,
    );
  });
});
