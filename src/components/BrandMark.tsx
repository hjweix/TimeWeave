import type { ImgHTMLAttributes } from "react";
import daybreak from "../assets/timeweave-daybreak.svg";

type BrandMarkProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "src" | "width" | "height"> & {
  size?: number;
};

/** The shared TimeWeave brand mark. */
export function BrandMark({ size = 28, style, ...props }: BrandMarkProps) {
  return (
    <img
      src={daybreak}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ width: size, height: size, borderRadius: size * 0.24, ...style }}
      {...props}
    />
  );
}
