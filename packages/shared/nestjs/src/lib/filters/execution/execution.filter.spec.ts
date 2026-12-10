import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import {
  DomainForbiddenError,
  DomainNotFoundError,
  DomainValidationError,
  DomainVersionConflictError,
} from '@smartsoft001/domain-core';

import { AppExceptionFilter } from './exception.filter';

describe('shared-nestjs: ExceptionFilter', () => {
  let appExceptionFilter: AppExceptionFilter;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AppExceptionFilter],
    }).compile();

    appExceptionFilter = module.get<AppExceptionFilter>(AppExceptionFilter);
  });

  it('should handle HttpException', () => {
    const mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      send: jest.fn(),
    };
    const mockHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: () => mockResponse,
      }),
    } as unknown as ArgumentsHost;
    const exception = new HttpException('Forbidden', HttpStatus.FORBIDDEN);

    appExceptionFilter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(mockResponse.json).toHaveBeenCalledWith({ details: 'Forbidden' });
  });

  it('should handle DomainValidationError', () => {
    const mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      send: jest.fn(),
    };
    const mockHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: () => mockResponse,
      }),
    } as unknown as ArgumentsHost;
    const exception = {
      type: DomainValidationError,
      message: 'Validation failed',
    };

    appExceptionFilter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith({
      details: 'Validation failed',
    });
  });

  it('should handle DomainForbiddenError', () => {
    const mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      send: jest.fn(),
    };
    const mockHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: () => mockResponse,
      }),
    } as unknown as ArgumentsHost;
    const exception = { type: DomainForbiddenError, message: 'Access denied' };

    appExceptionFilter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(mockResponse.json).toHaveBeenCalledWith({
      details: 'Access denied',
    });
  });

  it('should handle internal server error', () => {
    const mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      send: jest.fn(),
    };
    const mockHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: () => mockResponse,
      }),
    } as unknown as ArgumentsHost;
    const exception = { message: 'Internal server error' };

    appExceptionFilter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
    expect(mockResponse.json).toHaveBeenCalledWith({
      details: 'Internal server error',
    });
  });

  describe('not found and version conflict', () => {
    function createResponse() {
      return {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        send: jest.fn(),
      };
    }

    function createHost(response: ReturnType<typeof createResponse>) {
      return {
        switchToHttp: jest.fn().mockReturnValue({
          getResponse: () => response,
        }),
      } as unknown as ArgumentsHost;
    }

    it.each([
      [DomainNotFoundError, HttpStatus.NOT_FOUND],
      [DomainVersionConflictError, HttpStatus.CONFLICT],
    ])('should answer %p with %d and its message', (type, status) => {
      const mockResponse = createResponse();

      appExceptionFilter.catch(
        { type, message: 'Order o-1' },
        createHost(mockResponse),
      );

      expect(mockResponse.status).toHaveBeenCalledWith(status);
      expect(mockResponse.json).toHaveBeenCalledWith({ details: 'Order o-1' });
    });

    it('should answer an instance of a subclass of DomainNotFoundError with 404', () => {
      class OrderNotFoundError extends DomainNotFoundError {}
      const mockResponse = createResponse();

      appExceptionFilter.catch(
        new OrderNotFoundError('Order not found: o-1'),
        createHost(mockResponse),
      );

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
      expect(mockResponse.json).toHaveBeenCalledWith({
        details: 'Order not found: o-1',
      });
    });

    it('should answer an instance of DomainVersionConflictError with 409', () => {
      const mockResponse = createResponse();

      appExceptionFilter.catch(
        new DomainVersionConflictError('Order o-1 changed'),
        createHost(mockResponse),
      );

      expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
      expect(mockResponse.json).toHaveBeenCalledWith({
        details: 'Order o-1 changed',
      });
    });
  });
});
