import type { ThreatNode, Vec3, VesselRecord } from './types';

/**
 * Binary Max-Heap Priority Queue for Threat Triage.
 * Keeps P1 Critical (highest priority score) at index 0.
 * Complexity: O(1) peek/has/getById, O(log n) insert/upsert/extractMax.
 */
export class ThreatPriorityHeap {
  private heap: ThreatNode[] = [];
  private indexById: Map<string, number> = new Map();

  size(): number {
    return this.heap.length;
  }

  peek(): ThreatNode | undefined {
    return this.heap[0];
  }

  toArray(): ThreatNode[] {
    return this.heap.map((node) => ({ ...node }));
  }

  has(id: string): boolean {
    return this.indexById.has(id);
  }

  getById(id: string): ThreatNode | undefined {
    const idx = this.indexById.get(id);
    if (idx === undefined) return undefined;
    return this.heap[idx];
  }

  upsert(node: ThreatNode): boolean {
    const existingIdx = this.indexById.get(node.id);
    if (existingIdx !== undefined) {
      const existing = this.heap[existingIdx];
      const merged: ThreatNode = {
        ...existing,
        ...node,
        dispatched: existing.dispatched || node.dispatched,
        priority: Math.max(existing.priority, node.priority),
      };
      this.heap[existingIdx] = merged;
      // Priority is monotonically non-decreasing (Math.max), so heap invariant only needs bubbleUp.
      this.bubbleUp(existingIdx);
      return false;
    }

    const idx = this.heap.length;
    this.heap.push({ ...node });
    this.indexById.set(node.id, idx);
    this.bubbleUp(idx);
    return true;
  }

  extractMax(): ThreatNode | undefined {
    if (this.heap.length === 0) return undefined;
    const max = this.heap[0];
    this.indexById.delete(max.id);
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.indexById.set(last.id, 0);
      this.sinkDown(0);
    }
    return max;
  }

  markDispatched(id: string): boolean {
    const idx = this.indexById.get(id);
    if (idx === undefined) return false;
    this.heap[idx] = { ...this.heap[idx], dispatched: true };
    return true;
  }

  clear(): void {
    this.heap = [];
    this.indexById.clear();
  }

  private swap(i: number, j: number): void {
    const tmp = this.heap[i];
    this.heap[i] = this.heap[j];
    this.heap[j] = tmp;
    this.indexById.set(this.heap[i].id, i);
    this.indexById.set(this.heap[j].id, j);
  }

  private bubbleUp(idx: number): void {
    let current = idx;
    while (current > 0) {
      const parent = (current - 1) >> 1;
      if (this.heap[current].priority <= this.heap[parent].priority) break;
      this.swap(current, parent);
      current = parent;
    }
  }

  private sinkDown(idx: number): void {
    let current = idx;
    const length = this.heap.length;
    while (true) {
      const left = 2 * current + 1;
      const right = 2 * current + 2;
      let largest = current;

      if (left < length && this.heap[left].priority > this.heap[largest].priority) {
        largest = left;
      }
      if (right < length && this.heap[right].priority > this.heap[largest].priority) {
        largest = right;
      }
      if (largest === current) break;
      this.swap(current, largest);
      current = largest;
    }
  }
}

export interface BufferedPacket {
  id: string;
  timestamp: string;
  kind: 'THREAT_ALERT' | 'TELEMETRY';
  payload: ThreatNode;
}

/**
 * Bounded Circular Queue (Ring Buffer) for Comms Blackout offline telemetry buffering.
 * Overwrites oldest packet cleanly when full so memory remains O(capacity).
 */
export class CircularTelemetryBuffer {
  private buffer: Array<BufferedPacket | undefined>;
  private head = 0; // next write slot
  private tail = 0; // oldest valid slot
  private count = 0;
  readonly capacity: number;

  constructor(capacity = 200) {
    this.capacity = Math.max(1, capacity);
    this.buffer = new Array<BufferedPacket | undefined>(this.capacity);
  }

  size(): number {
    return this.count;
  }

  isFull(): boolean {
    return this.count === this.capacity;
  }

  enqueue(packet: BufferedPacket): boolean {
    let overwritten = false;
    this.buffer[this.head] = packet;
    this.head = (this.head + 1) % this.capacity;
    if (this.count === this.capacity) {
      this.tail = (this.tail + 1) % this.capacity;
      overwritten = true;
    } else {
      this.count += 1;
    }
    return overwritten;
  }

  dequeue(): BufferedPacket | undefined {
    if (this.count === 0) return undefined;
    const item = this.buffer[this.tail];
    this.buffer[this.tail] = undefined;
    this.tail = (this.tail + 1) % this.capacity;
    this.count -= 1;
    return item;
  }

  flushAll(): BufferedPacket[] {
    const out: BufferedPacket[] = [];
    while (this.count > 0) {
      const item = this.dequeue();
      if (item) out.push(item);
    }
    return out;
  }
}

/**
 * Bounded O(1) LIFO Circular Stack for Ghost-Net Entanglement Backtracking.
 * Records safe 3D waypoints so the ROV can reverse cleanly along its breadcrumb trail
 * without O(n) array shifting when full.
 */
export class PathBacktrackStack {
  private buffer: Array<Vec3 | undefined>;
  private head = 0; // next write slot
  private count = 0;
  readonly maxDepth: number;
  readonly minSpacingM: number;

  constructor(maxDepth = 180, minSpacingM = 1.6) {
    this.maxDepth = Math.max(1, maxDepth);
    this.minSpacingM = minSpacingM;
    this.buffer = new Array<Vec3 | undefined>(this.maxDepth);
  }

  size(): number {
    return this.count;
  }

  peek(): Vec3 | undefined {
    if (this.count === 0) return undefined;
    const topIdx = (this.head - 1 + this.maxDepth) % this.maxDepth;
    return this.buffer[topIdx];
  }

  pushIfMoved(pos: Vec3): boolean {
    const last = this.peek();
    if (last) {
      const dx = pos.x - last.x;
      const dy = pos.y - last.y;
      const dz = pos.z - last.z;
      if (dx * dx + dy * dy + dz * dz < this.minSpacingM * this.minSpacingM) {
        return false;
      }
    }
    this.buffer[this.head] = { x: pos.x, y: pos.y, z: pos.z };
    this.head = (this.head + 1) % this.maxDepth;
    if (this.count < this.maxDepth) {
      this.count += 1;
    }
    return true;
  }

  pop(): Vec3 | undefined {
    if (this.count === 0) return undefined;
    this.head = (this.head - 1 + this.maxDepth) % this.maxDepth;
    const item = this.buffer[this.head];
    this.buffer[this.head] = undefined;
    this.count -= 1;
    return item;
  }

  toArray(): Vec3[] {
    const out: Vec3[] = new Array(this.count);
    const start = (this.head - this.count + this.maxDepth) % this.maxDepth;
    for (let i = 0; i < this.count; i++) {
      const p = this.buffer[(start + i) % this.maxDepth]!;
      out[i] = { x: p.x, y: p.y, z: p.z };
    }
    return out;
  }

  copyToFloat32(target: Float32Array): number {
    const n = Math.min(this.count, Math.floor(target.length / 3));
    const start = (this.head - n + this.maxDepth) % this.maxDepth;
    for (let i = 0; i < n; i++) {
      const p = this.buffer[(start + i) % this.maxDepth]!;
      const o = i * 3;
      target[o] = p.x;
      target[o + 1] = p.y;
      target[o + 2] = p.z;
    }
    return n;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}

/**
 * O(1) Hash Table Vessel Registry keyed by MMSI.
 */
export class VesselRegistry {
  private table: Map<string, VesselRecord> = new Map();

  register(vessel: VesselRecord): void {
    this.table.set(vessel.mmsi, { ...vessel, history: [...vessel.history] });
  }

  lookup(mmsi: string): VesselRecord | undefined {
    return this.table.get(mmsi);
  }

  update(mmsi: string, patch: Partial<VesselRecord>): boolean {
    const existing = this.table.get(mmsi);
    if (!existing) return false;
    this.table.set(mmsi, {
      ...existing,
      ...patch,
      history: patch.history ? [...patch.history] : existing.history,
    });
    return true;
  }

  listAll(): VesselRecord[] {
    return Array.from(this.table.values());
  }

  size(): number {
    return this.table.size;
  }
}
