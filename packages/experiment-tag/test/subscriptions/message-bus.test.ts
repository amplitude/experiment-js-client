import { MessageBus } from 'src/subscriptions/message-bus';

test('a throwing subscriber does not stop later subscribers or the group', () => {
  const bus = new MessageBus();
  const calls: string[] = [];
  bus.subscribe('url_change', () => {
    throw new Error('subscriber failed');
  });
  bus.subscribe('url_change', () => calls.push('next'));
  bus.groupSubscribe('url_change', () => calls.push('group'));

  bus.publish('url_change');

  expect(calls).toEqual(['next', 'group']);
});

test('a throwing group callback does not escape publish', () => {
  const bus = new MessageBus();
  bus.groupSubscribe('url_change', () => {
    throw new Error('group failed');
  });

  expect(() => bus.publish('url_change')).not.toThrow();
});
