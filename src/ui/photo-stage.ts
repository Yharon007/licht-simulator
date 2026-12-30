import type { Point } from '../core/lights';

export interface StageTool {
  /** Zeichnet über das Foto, in Bildschirm-Koordinaten */
  overlay?: (context: CanvasRenderingContext2D, stage: PhotoStage) => void;
  onStart?: (point: Point) => void;
  onMove?: (point: Point, previous: Point) => void;
  /** `tapped`: der Finger hat sich nicht bewegt */
  onEnd?: (point: Point, tapped: boolean) => void;
  /** Ein zweiter Finger kam dazu: Aktion verwerfen, jetzt wird gezoomt */
  onCancel?: () => void;
}

/**
 * Fotofläche: ein Finger bedient das Werkzeug, zwei Finger zoomen und
 * verschieben. Alle Punkte für das Werkzeug sind Bildpixel.
 */
export class PhotoStage {
  scale = 1;
  private offset: Point = { x: 0, y: 0 };
  private fitScale = 1;
  private image: CanvasImageSource | null = null;
  private frame = 0;
  private readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d')!;
  private readonly pointers = new Map<number, Point>();
  private active: { start: Point; last: Point; moved: boolean } | null = null;
  private readonly observer = new ResizeObserver(() => this.fit());

  constructor(
    private readonly host: HTMLElement,
    private readonly width: number,
    private readonly height: number,
    private readonly tool: StageTool,
  ) {
    host.append(this.canvas);
    host.addEventListener('pointerdown', this.down);
    host.addEventListener('pointermove', this.move);
    host.addEventListener('pointerup', this.up);
    host.addEventListener('pointercancel', this.up);
    this.observer.observe(host);
  }

  show(image: CanvasImageSource): void {
    this.image = image;
    this.redraw();
  }

  toScreen({ x, y }: Point): Point {
    return { x: x * this.scale + this.offset.x, y: y * this.scale + this.offset.y };
  }

  /** Bildpunkt in der Mitte des sichtbaren Ausschnitts */
  get center(): Point {
    return this.toImage({ x: this.host.clientWidth / 2, y: this.host.clientHeight / 2 });
  }

  redraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
  }

  private toImage({ x, y }: Point): Point {
    return { x: (x - this.offset.x) / this.scale, y: (y - this.offset.y) / this.scale };
  }

  private fit(): void {
    const { clientWidth, clientHeight } = this.host;
    const zoomed = this.scale > this.fitScale * 1.01;
    this.fitScale = Math.min(clientWidth / this.width, clientHeight / this.height);
    if (!zoomed || this.scale < this.fitScale) this.scale = this.fitScale;
    this.offset = {
      x: this.keepVisible(this.offset.x, this.width * this.scale, clientWidth),
      y: this.keepVisible(this.offset.y, this.height * this.scale, clientHeight),
    };
    this.redraw();
  }

  private draw(): void {
    const { canvas, context, host } = this;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(host.clientWidth * ratio);
    canvas.height = Math.round(host.clientHeight * ratio);
    if (!this.image) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.save();
    context.translate(this.offset.x, this.offset.y);
    context.scale(this.scale, this.scale);
    context.drawImage(this.image, 0, 0);
    context.restore();
    this.tool.overlay?.(context, this);
  }

  private local(event: PointerEvent): Point {
    const box = this.host.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private readonly down = (event: PointerEvent) => {
    if (this.pointers.size >= 2) return;
    this.host.setPointerCapture(event.pointerId);
    const point = this.local(event);
    this.pointers.set(event.pointerId, point);
    if (this.pointers.size === 1) {
      this.active = { start: point, last: point, moved: false };
      this.tool.onStart?.(this.toImage(point));
    } else if (this.active) {
      this.active = null;
      this.tool.onCancel?.();
    }
  };

  private readonly move = (event: PointerEvent) => {
    const before = this.pointers.get(event.pointerId);
    if (!before) return;
    const point = this.local(event);
    if (this.pointers.size === 2) {
      const other = [...this.pointers].find(([id]) => id !== event.pointerId)![1];
      this.pinch(before, point, other);
    }
    this.pointers.set(event.pointerId, point);
    if (!this.active) return;
    const { start, last } = this.active;
    if (!this.active.moved && Math.hypot(point.x - start.x, point.y - start.y) < 5) return;
    this.active.moved = true;
    this.active.last = point;
    this.tool.onMove?.(this.toImage(point), this.toImage(last));
  };

  private readonly up = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId) || !this.active) return;
    const { last, moved } = this.active;
    this.active = null;
    if (event.type === 'pointercancel') this.tool.onCancel?.();
    else this.tool.onEnd?.(this.toImage(last), !moved);
  };

  private pinch(before: Point, after: Point, other: Point): void {
    const oldGap = Math.max(20, Math.hypot(before.x - other.x, before.y - other.y));
    const newGap = Math.max(20, Math.hypot(after.x - other.x, after.y - other.y));
    const scale = Math.min(this.fitScale * 12, Math.max(this.fitScale, (this.scale * newGap) / oldGap));
    // Der Bildpunkt zwischen den Fingern bleibt zwischen den Fingern
    const anchor = this.toImage({ x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 });
    this.scale = scale;
    this.offset = {
      x: this.keepVisible((after.x + other.x) / 2 - anchor.x * scale, this.width * scale, this.host.clientWidth),
      y: this.keepVisible((after.y + other.y) / 2 - anchor.y * scale, this.height * scale, this.host.clientHeight),
    };
    this.redraw();
  }

  private keepVisible(offset: number, size: number, room: number): number {
    if (size <= room) return (room - size) / 2;
    return Math.min(0, Math.max(room - size, offset));
  }
}
