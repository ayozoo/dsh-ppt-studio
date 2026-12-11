import { afterEach, beforeAll, describe, expect, it } from "vitest";

type Listener = (event: { type: string }) => void;

class StubCanvas {
  listeners = new Map<string, Listener[]>();
  addEventListener(type: string, listener: Listener, options?: { signal?: { aborted: boolean; addEventListener: (t: string, l: () => void) => void } }) {
    if (options?.signal?.aborted) return;
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    options?.signal?.addEventListener("abort", () => {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== listener));
    });
  }
  removeEventListener(type: string, listener: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== listener));
  }
  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener({ type });
  }
  listenerCount(type: string) {
    return (this.listeners.get(type) ?? []).length;
  }
}

type StubContext = { tag: string };

const contexts = new Map<string, StubContext | null>();
const originalGetContext = function (this: StubCanvas, id: string): StubContext | null {
  return contexts.get(id) ?? null;
};
(StubCanvas.prototype as unknown as { getContext: typeof originalGetContext }).getContext = originalGetContext;
const StubHTMLCanvasElement = Object.defineProperties(
  function StubCanvasElement(this: StubCanvas) {
    return this;
  },
  {
    prototype: { value: StubCanvas.prototype },
  },
) as unknown as { prototype: object; new (): StubCanvas };
Object.defineProperty(globalThis, "HTMLCanvasElement", {
  configurable: true,
  value: StubHTMLCanvasElement,
});
Object.defineProperty(globalThis, "AbortController", {
  configurable: true,
  value: class {
    aborted = false;
    listeners: Array<() => void> = [];
    signal = {
      aborted: false,
      addEventListener: (_type: string, listener: () => void) => {
        this.listeners.push(listener);
      },
    };
    abort() {
      if (this.aborted) return;
      this.aborted = true;
      this.signal.aborted = true;
      for (const listener of this.listeners) listener();
    }
  },
});

let guard: typeof import("../src/lib/glass-webgl-guard");
let losses: number;
let restores: number;
let detach: () => void;

function makeCanvas(): StubCanvas {
  return new StubCanvas();
}

function contextOf(canvas: StubCanvas, id: string): StubContext | null {
  return (canvas as unknown as { getContext: (id: string) => StubContext | null }).getContext(id);
}

beforeAll(async () => {
  guard = await import("../src/lib/glass-webgl-guard");
});

afterEach(() => {
  detach?.();
  guard.teardownGlassWebglGuard();
  losses = 0;
  restores = 0;
});

describe("Liquid Glass offscreen WebGL2 guard (architecture §9.11)", () => {
  it("subscribes only non-null webgl2 contexts and passes every other call through untouched", async () => {
    contexts.set("webgl2", { tag: "gl" });
    contexts.set("2d", null);
    detach = guard.installGlassWebglGuard({
      onLoss: () => {
        losses += 1;
      },
      onRestored: () => {
        restores += 1;
      },
    });
    const webgl = makeCanvas();
    expect(contextOf(webgl, "webgl2")).toEqual({ tag: "gl" });
    expect(webgl.listenerCount("webglcontextlost")).toBe(1);
    const plain2d = makeCanvas();
    expect(contextOf(plain2d, "2d")).toBeNull();
    expect(plain2d.listenerCount("webglcontextlost")).toBe(0);
    expect(contextOf(plain2d, "weird-id")).toBeNull();
    expect(plain2d.listenerCount("weird-id")).toBe(0);
  });

  it("subscribes each canvas once, counts consecutive losses, and resets on restore", async () => {
    contexts.set("webgl2", { tag: "gl" });
    detach = guard.installGlassWebglGuard({
      onLoss: () => {
        losses += 1;
      },
      onRestored: () => {
        restores += 1;
      },
    });
    const canvas = makeCanvas();
    contextOf(canvas, "webgl2");
    contextOf(canvas, "webgl2");
    expect(canvas.listenerCount("webglcontextlost")).toBe(1);
    canvas.emit("webglcontextlost");
    canvas.emit("webglcontextlost");
    expect(losses).toBe(2);
    canvas.emit("webglcontextrestored");
    expect(restores).toBe(1);
    canvas.emit("webglcontextlost");
    expect(losses).toBe(3);
  });

  it("excludes the marked capability-probe canvas from tracking", async () => {
    contexts.set("webgl2", { tag: "gl" });
    detach = guard.installGlassWebglGuard({
      onLoss: () => {
        losses += 1;
      },
      onRestored: () => {
        restores += 1;
      },
    });
    const probeCanvas = makeCanvas();
    guard.markGlassProbeCanvas(probeCanvas);
    expect(contextOf(probeCanvas, "webgl2")).toEqual({ tag: "gl" });
    expect(probeCanvas.listenerCount("webglcontextlost")).toBe(0);
    expect(probeCanvas.listenerCount("webglcontextrestored")).toBe(0);
  });

  it("is idempotent across re-install and restores the exact original reference on teardown", async () => {
    contexts.set("webgl2", { tag: "gl" });
    detach = guard.installGlassWebglGuard({
      onLoss: () => {
        losses += 1;
      },
      onRestored: () => {
        restores += 1;
      },
    });
    const wrapped = StubCanvas.prototype.getContext;
    expect(wrapped).not.toBe(originalGetContext);
    const canvas = makeCanvas();
    contextOf(canvas, "webgl2");
    detach = guard.installGlassWebglGuard({
      onLoss: () => {
        losses += 1;
      },
      onRestored: () => {
        restores += 1;
      },
    });
    expect(StubCanvas.prototype.getContext).toBe(wrapped);
    contextOf(canvas, "webgl2");
    expect(canvas.listenerCount("webglcontextlost")).toBe(1);
    canvas.emit("webglcontextlost");
    expect(losses).toBe(1);
    guard.teardownGlassWebglGuard();
    expect(StubCanvas.prototype.getContext).toBe(originalGetContext);
    expect(Object.hasOwn(originalGetContext, Symbol.for("dsh-ppt-studio.glass-webgl-guard"))).toBe(false);
    expect(canvas.listenerCount("webglcontextlost")).toBe(0);
    canvas.emit("webglcontextlost");
    expect(losses).toBe(1);
    detach = () => {};
  });
});
