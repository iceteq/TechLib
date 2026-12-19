import { useRef, type ImgHTMLAttributes } from 'react';
import { requestImageResign } from '../../lib/imageUrlRecovery';

interface SignedImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  imageId: string;
}

function canResignSrc(src: string): boolean {
  return Boolean(src) && !src.startsWith('blob:') && !src.startsWith('data:');
}

/** Image that asks for a fresh signed URL once per failed src. */
export function SignedImage({ imageId, onError, src, ...props }: SignedImageProps) {
  const attempted = useRef(new Set<string>());
  const srcKey = typeof src === 'string' ? src : '';

  return (
    <img
      {...props}
      src={src}
      onError={(event) => {
        onError?.(event);
        if (!canResignSrc(srcKey) || attempted.current.has(srcKey)) return;
        attempted.current.add(srcKey);
        requestImageResign(imageId);
      }}
    />
  );
}
