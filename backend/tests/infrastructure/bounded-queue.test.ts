import { BoundedQueue } from '../../src/infrastructure/bounded-queue';

describe('BoundedQueue', () => {
  it('runs tasks up to concurrency limit', async () => {
    const queue = new BoundedQueue(2, 10);
    const order: number[] = [];

    queue.add(async () => {
      order.push(1);
    });
    queue.add(async () => {
      order.push(2);
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(order).toEqual([1, 2]);
    expect(queue.inFlightCount).toBe(0);
  });

  it('queues tasks beyond concurrency limit', async () => {
    const queue = new BoundedQueue(1, 10);
    const order: number[] = [];
    let resolveFirst!: () => void;

    queue.add(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    queue.add(async () => {
      order.push(2);
    });

    expect(queue.inFlightCount).toBe(1);
    expect(queue.size).toBe(1);

    resolveFirst();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(order).toEqual([2]);
    expect(queue.inFlightCount).toBe(0);
    expect(queue.size).toBe(0);
  });

  it('rejects tasks when full', () => {
    const queue = new BoundedQueue(1, 2);

    // Fill concurrency (1 running)
    queue.add(() => new Promise(() => {}));
    // Fill queue (2 pending)
    expect(queue.add(async () => {})).toBe(true);
    expect(queue.add(async () => {})).toBe(true);
    // Queue full
    expect(queue.add(async () => {})).toBe(false);
  });

  it('clears pending tasks without affecting running', async () => {
    const queue = new BoundedQueue(1, 10);
    let resolveFirst!: () => void;
    const ran: number[] = [];

    queue.add(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    queue.add(async () => {
      ran.push(2);
    });
    queue.add(async () => {
      ran.push(3);
    });

    expect(queue.size).toBe(2);

    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.inFlightCount).toBe(1);

    resolveFirst();
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Pending tasks were dropped — only the running one completed
    expect(ran).toEqual([]);
  });

  it('drains automatically as tasks complete', async () => {
    const queue = new BoundedQueue(2, 10);
    const order: number[] = [];

    for (let i = 1; i <= 5; i++) {
      const n = i;
      queue.add(async () => {
        order.push(n);
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(order).toEqual([1, 2, 3, 4, 5]);
    expect(queue.inFlightCount).toBe(0);
    expect(queue.size).toBe(0);
  });

  it('calls onDrain when a pending task starts running', async () => {
    const queue = new BoundedQueue(1, 10);
    const drainSizes: number[] = [];
    queue.onDrain = () => drainSizes.push(queue.size);

    let resolveFirst!: () => void;
    queue.add(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    queue.add(async () => {});
    queue.add(async () => {});

    expect(queue.size).toBe(2);

    resolveFirst();
    await new Promise((resolve) => setTimeout(resolve, 50));

    // onDrain called twice — once when each pending task started
    expect(drainSizes).toEqual([1, 0]);
  });

  it('handles task errors without breaking the queue', async () => {
    const queue = new BoundedQueue(1, 10);
    const order: number[] = [];

    queue.add(async () => {
      throw new Error('boom');
    });
    queue.add(async () => {
      order.push(2);
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    // The erroring task didn't block the queue
    expect(order).toEqual([2]);
    expect(queue.inFlightCount).toBe(0);
  });
});
