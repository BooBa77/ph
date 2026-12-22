import { describe, expect, it } from 'vitest';

import { TopologyEventsService } from './topology-events.service';
import type { TopologyEvent } from './topology-events.service';

describe('TopologyEventsService', () => {
  it('доставляет сигнал пересборки подписчикам и не после отписки', () => {
    const service = new TopologyEventsService();
    const received: TopologyEvent[] = [];
    const subscription = service
      .stream()
      .subscribe((event) => received.push(event));

    service.emitGraphChanged('user-1');
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      scope: 'graph',
      actorId: 'user-1',
    });
    expect(Number.isNaN(Date.parse(received[0]!.at))).toBe(false);

    subscription.unsubscribe();
    service.emitGraphChanged('user-2');
    expect(received).toHaveLength(1);
  });
});
