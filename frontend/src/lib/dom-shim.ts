/**
 * A jsdom shim that gives elements a real size.
 *
 * React Flow measures its nodes and handles with getBoundingClientRect to
 * work out where the edges attach. jsdom has no layout engine, so every
 * measurement comes back as zero and React Flow decides the node was never
 * rendered, which means no edges are drawn.
 *
 * This shim reports a fixed size for every element, so the components under
 * test behave the way they do in a browser.
 */
import { JSDOM } from "jsdom";

export interface DomHandle {
  dom: JSDOM;
  cleanup: () => void;
}

/** The size every element reports. */
const WIDTH = 120;
const HEIGHT = 96;

/**
 * Installs the shim and returns the jsdom instance.
 *
 * The caller is responsible for putting the globals in place.
 */
export function installDom(): JSDOM {
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='root'></div></body></html>",
    { url: "http://localhost:3000/tree", pretendToBeVisual: true },
  );

  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.SVGGraphicsElement = dom.window.SVGGraphicsElement;
  g.MouseEvent = dom.window.MouseEvent;
  g.Event = dom.window.Event;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    dom.window.setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  // React Flow measures its container with a ResizeObserver, which jsdom
  // does not implement. React Flow relies on the observer firing to work out
  // where the handles are, and without that the edges are never drawn, so the
  // shim reports the observed element as soon as it is observed.
  g.ResizeObserver = class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe(target: HTMLElement) {
      const entry = {
        target,
        contentRect: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
        borderBoxSize: [{ inlineSize: WIDTH, blockSize: HEIGHT }],
        contentBoxSize: [{ inlineSize: WIDTH, blockSize: HEIGHT }],
        devicePixelContentBoxSize: [{ inlineSize: WIDTH, blockSize: HEIGHT }],
      };
      // A real ResizeObserver reports asynchronously. Reporting during
      // `observe` would run before React Flow's store update is settled.
      setTimeout(() => this.callback([entry]), 0);
    }
    unobserve() {}
    disconnect() {}
  };
  g.DOMMatrixReadOnly = class {
    m22 = 1;
    constructor(_transform?: string) {}
  };

  // jsdom has no layout, so every element measures as zero. React Flow skips
  // nodes that measure as zero, and without nodes there are no edges. Giving
  // every element a size makes the components behave as they do in a browser.
  dom.window.Element.prototype.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: WIDTH,
      bottom: HEIGHT,
      width: WIDTH,
      height: HEIGHT,
      toJSON: () => ({}),
    };
  };

  return dom;
}
