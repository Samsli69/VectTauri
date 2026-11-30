/**
 * Utility Functions Tests
 * Tests for async utilities
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import AsyncUtils from '../utils/async-utils.js';

// =============================================================================
// ASYNC UTILS TESTS
// =============================================================================

describe('AsyncUtils', () => {
    describe('sleep', () => {
        it('should resolve after specified time', async () => {
            const start = Date.now();
            await AsyncUtils.sleep(50);
            const elapsed = Date.now() - start;
            expect(elapsed).toBeGreaterThanOrEqual(45); // Allow small variance
        });

        it('should return a promise', () => {
            const result = AsyncUtils.sleep(0);
            expect(result).toBeInstanceOf(Promise);
        });
    });

    describe('retry', () => {
        it('should return result on first success', async () => {
            const fn = vi.fn().mockResolvedValue('success');
            const result = await AsyncUtils.retry(fn);
            expect(result).toBe('success');
            expect(fn).toHaveBeenCalledTimes(1);
        });

        it('should retry on failure', async () => {
            const fn = vi.fn()
                .mockRejectedValueOnce(new Error('fail'))
                .mockRejectedValueOnce(new Error('fail'))
                .mockResolvedValue('success');

            const result = await AsyncUtils.retry(fn, {
                maxAttempts: 3,
                delay: 10
            });

            expect(result).toBe('success');
            expect(fn).toHaveBeenCalledTimes(3);
        });

        it('should throw after max attempts', async () => {
            const fn = vi.fn().mockRejectedValue(new Error('always fails'));

            await expect(AsyncUtils.retry(fn, {
                maxAttempts: 2,
                delay: 10
            })).rejects.toThrow('always fails');

            expect(fn).toHaveBeenCalledTimes(2);
        });

        it('should call onRetry callback', async () => {
            const onRetry = vi.fn();
            const fn = vi.fn()
                .mockRejectedValueOnce(new Error('fail'))
                .mockResolvedValue('success');

            await AsyncUtils.retry(fn, {
                maxAttempts: 3,
                delay: 10,
                onRetry
            });

            expect(onRetry).toHaveBeenCalledTimes(1);
            expect(onRetry).toHaveBeenCalledWith(1, expect.any(Error));
        });

        it('should respect shouldRetry callback', async () => {
            const fn = vi.fn().mockRejectedValue(new Error('no retry'));
            const shouldRetry = vi.fn().mockReturnValue(false);

            await expect(AsyncUtils.retry(fn, {
                maxAttempts: 3,
                delay: 10,
                shouldRetry
            })).rejects.toThrow('no retry');

            expect(fn).toHaveBeenCalledTimes(1);
        });

        it('should apply exponential backoff', async () => {
            const fn = vi.fn()
                .mockRejectedValueOnce(new Error('fail'))
                .mockResolvedValue('success');

            const start = Date.now();
            await AsyncUtils.retry(fn, {
                maxAttempts: 2,
                delay: 50,
                backoffFactor: 2
            });
            const elapsed = Date.now() - start;

            // First retry should wait 50ms
            expect(elapsed).toBeGreaterThanOrEqual(40);
        });
    });

    describe('timeout', () => {
        it('should resolve if promise completes in time', async () => {
            const promise = Promise.resolve('done');
            const result = await AsyncUtils.timeout(promise, 100);
            expect(result).toBe('done');
        });

        it('should reject if promise exceeds timeout', async () => {
            const promise = AsyncUtils.sleep(200).then(() => 'done');

            await expect(AsyncUtils.timeout(promise, 50))
                .rejects.toThrow('Operation timed out');
        });

        it('should use custom error message', async () => {
            const promise = AsyncUtils.sleep(200);

            await expect(AsyncUtils.timeout(promise, 50, 'Custom timeout'))
                .rejects.toThrow('Custom timeout');
        });
    });

    describe('sequential', () => {
        it('should execute functions in order', async () => {
            const order = [];
            const fns = [
                async (val) => { order.push(1); return val + 1; },
                async (val) => { order.push(2); return val + 2; },
                async (val) => { order.push(3); return val + 3; }
            ];

            const result = await AsyncUtils.sequential(fns, 0);

            expect(result).toBe(6);
            expect(order).toEqual([1, 2, 3]);
        });

        it('should pass result to next function', async () => {
            const fns = [
                async (val) => val * 2,
                async (val) => val + 10
            ];

            const result = await AsyncUtils.sequential(fns, 5);
            expect(result).toBe(20); // (5 * 2) + 10
        });
    });

    describe('parallel', () => {
        it('should execute functions concurrently', async () => {
            const fns = [
                async () => 1,
                async () => 2,
                async () => 3
            ];

            const results = await AsyncUtils.parallel(fns);
            expect(results).toEqual([1, 2, 3]);
        });

        it('should respect concurrency limit', async () => {
            let concurrent = 0;
            let maxConcurrent = 0;

            const fns = Array(10).fill(null).map(() => async () => {
                concurrent++;
                maxConcurrent = Math.max(maxConcurrent, concurrent);
                await AsyncUtils.sleep(20);
                concurrent--;
                return 1;
            });

            await AsyncUtils.parallel(fns, 3);

            expect(maxConcurrent).toBeLessThanOrEqual(3);
        });
    });

    describe('rateLimiter', () => {
        afterEach(() => {
            vi.useRealTimers();
        });

        it('should allow calls up to limit', async () => {
            const limiter = AsyncUtils.rateLimiter(3, 1000);
            const fn = vi.fn().mockResolvedValue('ok');

            await limiter.execute(fn);
            await limiter.execute(fn);
            await limiter.execute(fn);

            expect(fn).toHaveBeenCalledTimes(3);

            limiter.destroy();
        });

        it('should have destroy method', () => {
            const limiter = AsyncUtils.rateLimiter(3, 1000);
            expect(typeof limiter.destroy).toBe('function');
            limiter.destroy();
        });
    });

    describe('batch', () => {
        it('should process items in batches', async () => {
            const items = [1, 2, 3, 4, 5];
            const processor = vi.fn().mockImplementation(batch => batch.map(x => x * 2));

            const results = await AsyncUtils.batch(items, processor, {
                batchSize: 2
            });

            expect(results).toEqual([2, 4, 6, 8, 10]);
            expect(processor).toHaveBeenCalledTimes(3); // 2 + 2 + 1
        });

        it('should call onProgress callback', async () => {
            const items = [1, 2, 3, 4];
            const onProgress = vi.fn();
            const processor = batch => batch.map(x => x * 2);

            await AsyncUtils.batch(items, processor, {
                batchSize: 2,
                onProgress
            });

            expect(onProgress).toHaveBeenCalledWith(2, 4);
            expect(onProgress).toHaveBeenCalledWith(4, 4);
        });
    });

    describe('memoize', () => {
        it('should cache results', async () => {
            const fn = vi.fn().mockResolvedValue('result');
            const memoized = AsyncUtils.memoize(fn);

            await memoized('arg1');
            await memoized('arg1');

            expect(fn).toHaveBeenCalledTimes(1);
        });

        it('should cache different arguments separately', async () => {
            const fn = vi.fn().mockImplementation(async (x) => x * 2);
            const memoized = AsyncUtils.memoize(fn);

            const result1 = await memoized(5);
            const result2 = await memoized(10);
            const result3 = await memoized(5);

            expect(result1).toBe(10);
            expect(result2).toBe(20);
            expect(result3).toBe(10);
            expect(fn).toHaveBeenCalledTimes(2);
        });

        it('should respect TTL', async () => {
            const fn = vi.fn().mockResolvedValue('result');
            const memoized = AsyncUtils.memoize(fn, { ttl: 50 });

            await memoized('arg');
            await AsyncUtils.sleep(60);
            await memoized('arg');

            expect(fn).toHaveBeenCalledTimes(2);
        });
    });

    describe('poll', () => {
        it('should poll until condition is met', async () => {
            let counter = 0;
            const fn = vi.fn().mockImplementation(() => ++counter);
            const condition = (result) => result >= 3;

            const result = await AsyncUtils.poll(fn, condition, {
                interval: 10,
                maxAttempts: 10
            });

            expect(result).toBe(3);
            expect(fn).toHaveBeenCalledTimes(3);
        });

        it('should throw after max attempts', async () => {
            const fn = vi.fn().mockResolvedValue('never');
            const condition = () => false;

            await expect(AsyncUtils.poll(fn, condition, {
                interval: 10,
                maxAttempts: 3
            })).rejects.toThrow('Polling max attempts exceeded');
        });
    });

    describe('map', () => {
        it('should map array with async function', async () => {
            const result = await AsyncUtils.map([1, 2, 3], async (x) => x * 2);
            expect(result).toEqual([2, 4, 6]);
        });

        it('should preserve order with concurrency limit', async () => {
            const result = await AsyncUtils.map(
                [100, 50, 10],
                async (ms) => {
                    await AsyncUtils.sleep(ms);
                    return ms;
                },
                2
            );

            // Results should be in original order despite different delays
            expect(result).toEqual([100, 50, 10]);
        });
    });

    describe('filter', () => {
        it('should filter with async predicate', async () => {
            const result = await AsyncUtils.filter(
                [1, 2, 3, 4, 5],
                async (x) => x % 2 === 0
            );
            expect(result).toEqual([2, 4]);
        });
    });

    describe('reduce', () => {
        it('should reduce with async reducer', async () => {
            const result = await AsyncUtils.reduce(
                [1, 2, 3, 4],
                async (acc, val) => acc + val,
                0
            );
            expect(result).toBe(10);
        });
    });

    describe('allSettled', () => {
        it('should separate fulfilled and rejected', async () => {
            const promises = [
                Promise.resolve('a'),
                Promise.reject(new Error('b')),
                Promise.resolve('c')
            ];

            const { results, errors } = await AsyncUtils.allSettled(promises);

            expect(results).toEqual([
                { index: 0, value: 'a' },
                { index: 2, value: 'c' }
            ]);
            expect(errors).toHaveLength(1);
            expect(errors[0].index).toBe(1);
        });
    });
});
