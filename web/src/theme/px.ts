// In `sx`, a bare number in padding/margin/gap means theme spacing and in borderRadius a multiple of the shape
// radius; px() turns a constant into real pixels whatever its type.
export const px = (value: number | string) => (typeof value === "number" ? `${value}px` : value);
