/**
 * Stub for `next/image` used during Node tests.
 *
 * `next/image` is a client component that needs the Next.js runtime, so the
 * tree page cannot be mounted in a unit test with the real module. The stub
 * renders a plain `<img>` so the markup stays equivalent.
 */
import { createElement } from "react";

export default function Image(props) {
  const { src, alt, width, height, unoptimized: _unoptimized, ...rest } = props;
  const resolved = typeof src === "object" && src !== null ? src.src : src;

  return createElement("img", {
    src: resolved,
    alt: alt ?? "",
    width,
    height,
    ...rest,
  });
}
