import Image from "next/image";

interface BrandMarkProps {
  /** Pixel size of the square tree emblem. */
  size?: number;
  /** Accessible label; omit to render the emblem as decorative. */
  alt?: string;
  className?: string;
}

/**
 * The GenTree emblem (stylised family tree with network nodes).
 * Replaces the old single-letter "G" tile.
 */
export function BrandMark({ size = 40, alt, className }: BrandMarkProps) {
  return (
    <Image
      src="/brand/logo-mark.png"
      alt={alt ?? ""}
      width={size}
      height={size}
      className={className}
      style={{ width: size, height: size }}
      unoptimized
    />
  );
}

interface BrandWordmarkProps {
  /** Rendered height of the "GenTree" wordmark in pixels. */
  height?: number;
  className?: string;
}

/**
 * The "GenTree" wordmark artwork, sized by height so it stays crisp.
 */
export function BrandWordmark({ height = 28, className }: BrandWordmarkProps) {
  return (
    <Image
      src="/brand/logo-wordmark.png"
      alt="GenTree"
      width={Math.round(height * 5.16)}
      height={height}
      className={className}
      style={{ height, width: "auto" }}
      unoptimized
    />
  );
}

/**
 * Horizontal lockup: emblem plus the GenTree wordmark.
 */
export function BrandLockup({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span className={`flex items-center gap-2 ${className ?? ""}`}>
      <BrandMark size={size} />
      <BrandWordmark height={Math.round(size * 1.05)} />
    </span>
  );
}
