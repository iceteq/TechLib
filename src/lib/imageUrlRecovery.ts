/**
 * Lets image tags ask the app to mint fresh signed URLs after a load failure
 * without threading a callback through every gallery and card.
 */

type ImageResignHandler = (imageId: string) => void;

let handler: ImageResignHandler | null = null;

export function setImageResignHandler(next: ImageResignHandler | null): void {
  handler = next;
}

export function requestImageResign(imageId: string): void {
  if (!imageId) return;
  handler?.(imageId);
}
