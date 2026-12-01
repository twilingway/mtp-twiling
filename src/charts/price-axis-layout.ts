import { PRICE_LABEL_FONT, PRICE_LABEL_PADDING } from "./last-price-label.js";

export function measurePriceAxisLabels(container: HTMLElement, fontSize: number) {
  const context = container.ownerDocument?.createElement("canvas").getContext("2d");
  if (context) context.font = `${fontSize}px ${PRICE_LABEL_FONT}`;
  return (texts: readonly string[]): number =>
    texts.reduce(
      (width, text) =>
        text
          ? Math.max(
              width,
              Math.ceil(
                (context?.measureText(text).width ?? text.length * fontSize * 0.6) +
                  PRICE_LABEL_PADDING
              )
            )
          : width,
      0
    );
}

export function priceAxisWidthLimit(containerWidth: number): number {
  return Math.floor(containerWidth * 0.45);
}
