import { describe, expect, test } from 'bun:test';
import { changeKey, mergeChanges, type SyncChange, type SyncCollection } from '@app/core';
import { Database } from 'bun:sqlite';
import { SyncStore } from '../src/store.ts';

const ch = (id: string, updatedAt: number, data: Record<string, unknown> = {}, over: Partial<SyncChange> = {}): SyncChange => ({
  collection: 'saved_item',
  id,
  updatedAt,
  deleted: false,
  data,
  ...over,
});

/** A device: its own replica of the records, a cursor, and changes waiting to be sent. */
class Device {
  records = new Map<string, SyncChange>();
  cursor = 0;
  outbox: SyncChange[] = [];
  constructor(
    private store: SyncStore,
    private user: string,
  ) {}
  edit(change: SyncChange) {
    this.records.set(changeKey(change), mergeChanges([...this.records.values()].filter((r) => changeKey(r) === changeKey(change)), [change])[0]!);
    this.outbox.push(change);
  }
  sync(limit?: number) {
    let more = true;
    while (more) {
      const res = this.store.sync(this.user, { cursor: this.cursor, changes: this.outbox.splice(0) }, limit);
      for (const r of mergeChanges([...this.records.values()], res.changes)) this.records.set(changeKey(r), r);
      this.cursor = res.cursor;
      more = res.more;
    }
  }
  view() {
    return [...this.records.values()].sort((a, b) => changeKey(a).localeCompare(changeKey(b)));
  }
}

const setup = () => new SyncStore(new Database(':memory:'));

describe('SyncStore', () => {
  test('first sync uploads; the next returns only newer changes', () => {
    const store = setup();
    const r1 = store.sync('u1', { cursor: 0, changes: [ch('a', 1), ch('b', 1)] });
    expect(r1.changes.map((c) => c.id)).toEqual(['a', 'b']);
    expect(r1.cursor).toBe(2);
    expect(store.sync('u1', { cursor: r1.cursor, changes: [] })).toEqual({ cursor: 2, changes: [], more: false });
  });

  test('re-sending the same change is a no-op (retries are safe)', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: [ch('a', 1, { v: 1 })] });
    const again = store.sync('u1', { cursor: 1, changes: [ch('a', 1, { v: 1 })] });
    expect(again.changes).toEqual([]);
    expect(store.count('u1')).toBe(1);
  });

  test('an older edit loses to the stored one', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: [ch('a', 5, { v: 'new' })] });
    const res = store.sync('u1', { cursor: 0, changes: [ch('a', 3, { v: 'old' })] });
    expect(res.changes).toEqual([ch('a', 5, { v: 'new' })]);
  });

  test('a device whose edit lost gets the winner back even if it is behind its cursor', () => {
    const store = setup();
    const r1 = store.sync('u1', { cursor: 0, changes: [ch('a', 5, { v: 'new' }), ch('b', 1)] });
    const res = store.sync('u1', { cursor: r1.cursor, changes: [ch('a', 3, { v: 'stale' })] });
    expect(res.changes).toEqual([ch('a', 5, { v: 'new' })]);
    expect(res.cursor).toBe(r1.cursor);
  });

  test('users are isolated', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: [ch('a', 1, { secret: 1 })] });
    expect(store.sync('u2', { cursor: 0, changes: [] }).changes).toEqual([]);
    store.sync('u2', { cursor: 0, changes: [ch('a', 9, { other: 1 })] });
    expect(store.sync('u1', { cursor: 0, changes: [] }).changes[0]!.data).toEqual({ secret: 1 });
  });

  test('pages large histories', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: Array.from({ length: 5 }, (_, i) => ch(`r${i}`, 1)) });
    const p1 = store.sync('u1', { cursor: 0, changes: [] }, 2);
    expect([p1.changes.length, p1.more, p1.cursor]).toEqual([2, true, 2]);
    const p3 = store.sync('u1', { cursor: 4, changes: [] }, 2);
    expect([p3.changes.length, p3.more, p3.cursor]).toEqual([1, false, 5]);
  });

  test('a cursor past the end (e.g. after a server restore) comes back lowered', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: [ch('a', 1)] });
    expect(store.sync('u1', { cursor: 50, changes: [] }).cursor).toBe(1);
  });

  test('deleteUser removes everything for that user only', () => {
    const store = setup();
    store.sync('u1', { cursor: 0, changes: [ch('a', 1)] });
    store.sync('u2', { cursor: 0, changes: [ch('a', 1)] });
    store.deleteUser('u1');
    expect([store.count('u1'), store.count('u2')]).toEqual([0, 1]);
  });
});

describe('two devices', () => {
  test('conflicting edits converge to the same result on both', () => {
    const store = setup();
    const mac = new Device(store, 'me');
    const phone = new Device(store, 'me');

    mac.edit(ch('line1', 100, { name: 'Najdorf' }));
    mac.sync();
    phone.sync();
    expect(phone.view()).toEqual(mac.view());

    // Offline on both: the phone renames later, the Mac deletes earlier.
    mac.edit(ch('line1', 200, { name: 'Najdorf' }, { deleted: true }));
    phone.edit(ch('line1', 300, { name: 'Najdorf 6.Bg5' }));
    mac.edit(ch('line2', 210, { name: 'Dragon' }));
    phone.sync();
    mac.sync();
    phone.sync();

    expect(mac.view()).toEqual(phone.view());
    expect(mac.view().map((r) => [r.id, r.deleted, r.data.name])).toEqual([
      ['line1', false, 'Najdorf 6.Bg5'],
      ['line2', false, 'Dragon'],
    ]);
  });

  test('a deletion made later wins over an earlier edit', () => {
    const store = setup();
    const mac = new Device(store, 'me');
    const phone = new Device(store, 'me');
    mac.edit(ch('f', 1, { username: 'Hikaru' }, { collection: 'followed_player' }));
    mac.sync();
    phone.sync();
    phone.edit(ch('f', 50, { username: 'Hikaru' }, { collection: 'followed_player', deleted: true }));
    mac.edit(ch('f', 20, { username: 'hikaru' }, { collection: 'followed_player' }));
    mac.sync();
    phone.sync();
    mac.sync();
    expect(mac.view()).toEqual(phone.view());
    expect(mac.view()[0]!.deleted).toBe(true);
  });

  test('puzzle attempts from both devices are all kept', () => {
    const store = setup();
    const mac = new Device(store, 'me');
    const phone = new Device(store, 'me');
    const attempt = (id: string, t: number): SyncChange => ch(id, t, { solved: true }, { collection: 'puzzle_attempt' as SyncCollection });
    mac.edit(attempt('a1', 1));
    mac.edit(attempt('a2', 2));
    phone.edit(attempt('p1', 1));
    mac.sync();
    phone.sync();
    mac.sync();
    expect(mac.view().map((r) => r.id)).toEqual(['a1', 'a2', 'p1']);
    expect(phone.view()).toEqual(mac.view());
  });

  test('a new device catches up in pages', () => {
    const store = setup();
    const mac = new Device(store, 'me');
    for (let i = 0; i < 25; i++) mac.edit(ch(`s${String(i).padStart(2, '0')}`, i));
    mac.sync();
    const phone = new Device(store, 'me');
    phone.sync(10);
    expect(phone.view()).toEqual(mac.view());
  });
});
