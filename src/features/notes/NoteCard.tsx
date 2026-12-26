import {
  memo,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  Camera,
  Check,
  ClipboardCheck,
  ImagePlus,
  Minus,
  Plus,
} from 'lucide-react';
import {
  NOTE_PREVIEW_IMAGE_LIMIT,
  SHOW_GUIDELINES,
  SHOW_SORTED,
} from '../../lib/config';
import { getBackground } from '../../lib/backgrounds';
import { formatNoteAge } from '../../lib/formatNoteAge';
import { noteTypeById, noteTypePathLabel } from '../../lib/noteTypes';
import type {
  GuidelineLine,
  Label,
  NoteDisposition,
  NoteType,
  NoteWithUrls,
  PhotoSource,
  StockLocation,
} from '../../lib/types';
import type { SearchHitReason } from '../../lib/searchNotes';
import { Barcode } from '../barcodes/Barcode';
import { PhotoSourcePill } from '../images/PhotoSourcePill';
import { LabelChip } from '../labels/LabelChip';
import { TypeChip } from './TypeChip';
import { GuidelineLinesList } from './GuidelineLinesList';
import {
  MetaAssignPopover,
  type MetaAssignField,
} from './MetaAssignPopover';
import { setNoteDragData } from '../../lib/noteDrag';
import { highlightMatches } from '../../lib/highlightMatch';
import { requestImageResign } from '../../lib/imageUrlRecovery';
import styles from './NoteCard.module.css';

const LONG_PRESS_MS = 500;
const MOVE_CANCEL_PX = 12;
/** Ignore click/contextmenu after long-press (mobile fires several of these). */
const SUPPRESS_MS = 1200;
/** Prefer signing when the card is near/in the viewport (~1–2 screens). */
const WALL_URL_ROOT_MARGIN = '800px 0px';

function WallThumb({
  imageId,
  thumbUrl,
  fullUrl,
  priority,
  badge,
  onVisibleWithoutUrl,
  openLabel,
  onOpenPhoto,
}: {
  imageId: string;
  thumbUrl: string;
  fullUrl: string;
  priority: boolean;
  badge?: ReactNode;
  onVisibleWithoutUrl?: (imageId: string) => void;
  openLabel?: string;
  onOpenPhoto?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  /** URL currently painted — may lag `src` while a better thumb warms. */
  const [shownSrc, setShownSrc] = useState('');
  const src = thumbUrl || fullUrl;
  const askedRef = useRef(false);
  const resignAttemptedRef = useRef(new Set<string>());

  useEffect(() => {
    askedRef.current = false;
    resignAttemptedRef.current = new Set();
    setLoaded(false);
    setShownSrc('');
  }, [imageId]);

  useEffect(() => {
    if (!src) {
      setShownSrc('');
      setLoaded(false);
      return;
    }
    if (src === shownSrc) return;

    // Already showing a photo — warm the new URL, then swap without fade-out.
    if (loaded && shownSrc) {
      let cancelled = false;
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        setShownSrc(src);
      };
      img.onerror = () => {
        if (cancelled) return;
        setShownSrc(src);
      };
      img.src = src;
      return () => {
        cancelled = true;
      };
    }

    setShownSrc(src);
    setLoaded(false);
  }, [src, shownSrc, loaded]);

  useEffect(() => {
    if (src || !onVisibleWithoutUrl) return;
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      if (!askedRef.current) {
        askedRef.current = true;
        onVisibleWithoutUrl(imageId);
      }
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || askedRef.current) return;
        askedRef.current = true;
        onVisibleWithoutUrl(imageId);
        io.disconnect();
      },
      { rootMargin: WALL_URL_ROOT_MARGIN },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [src, imageId, onVisibleWithoutUrl]);

  const image = shownSrc ? (
    <img
      src={shownSrc}
      alt=""
      className={`${styles.image} ${loaded ? styles.imageLoaded : ''}`}
      draggable={false}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      onLoad={(event) => {
        if (event.currentTarget.naturalWidth > 0) setLoaded(true);
      }}
      onError={(event) => {
        const el = event.currentTarget;
        if (fullUrl && el.src !== fullUrl) {
          setShownSrc(fullUrl);
          setLoaded(false);
          return;
        }
        const failedSrc = el.currentSrc || el.src;
        if (
          !failedSrc ||
          failedSrc.startsWith('blob:') ||
          failedSrc.startsWith('data:') ||
          resignAttemptedRef.current.has(failedSrc)
        ) {
          return;
        }
        resignAttemptedRef.current.add(failedSrc);
        requestImageResign(imageId);
      }}
    />
  ) : null;

  return (
    <div ref={wrapRef} className={styles.imageWrap}>
      {onOpenPhoto ? (
        <button
          type="button"
          className={styles.imageOpen}
          aria-label={openLabel ?? 'View photo'}
          onClick={(event) => {
            event.stopPropagation();
            onOpenPhoto();
          }}
        >
          {image}
        </button>
      ) : (
        image
      )}
      {badge}
    </div>
  );
}

interface NoteCardProps {
  note: NoteWithUrls;
  labels: Label[];
  noteTypes: NoteType[];
  stockLocations: StockLocation[];
  selecting: boolean;
  selected: boolean;
  /** Quantity in collection; 0 means not in collection. */
  cartQuantity: number;
  /** ✅ sorted / handled mark. */
  sorted?: boolean;
  showBarcodes: boolean;
  showPhotos: boolean;
  showDescription: boolean;
  showSpecialCase: boolean;
  showLabels: boolean;
  showAge: boolean;
  showTypeChip: boolean;
  showStock: boolean;
  onOpen: (noteId: string) => void;
  /** Open the larger wall photo view. Omitted while the card should only open the note. */
  onOpenPhoto?: (noteId: string) => void;
  onToggleSelect: (noteId: string) => void;
  onEnterSelect: (noteId: string) => void;
  onRangeSelect: (noteId: string) => void;
  onAssignDisposition?: (noteId: string, value: NoteDisposition) => void;
  onAssignGuidelineLines?: (noteId: string, lines: GuidelineLine[]) => void;
  onAssignCategory?: (noteId: string, value: string | null) => void;
  onAssignStock?: (noteId: string, value: string | null) => void;
  onAssignLabels?: (noteId: string, labelIds: string[]) => void;
  onAssignPhotoSource?: (noteId: string, value: PhotoSource | null) => void;
  onCreateLabel?: (name: string) => Promise<Label>;
  /** IDs included when this card is dragged (selected set). */
  dragNoteIds?: string[];
  onNotesDragStart?: () => void;
  /** Play capture highlight when this card lands on the wall. */
  pulse?: boolean;
  /** Softer highlight when someone else changed this note (live sync). */
  remotePulse?: boolean;
  onPulseEnd?: (noteId: string) => void;
  /** Active wall search — highlight matches on title/labels. */
  searchQuery?: string;
  /** Notes sharing this part number (incl. self). Show when > 1. */
  relatedCount?: number;
  onShowRelated?: (noteId: string) => void;
  /** Explicit used-with links (excluding self). Show when > 0. */
  usedWithCount?: number;
  onShowUsedWith?: (noteId: string) => void;
  /** Explicit similar links (excluding self). Show when > 0. */
  similarCount?: number;
  onShowSimilar?: (noteId: string) => void;
  /** Why this card appeared in search results. */
  searchHitReason?: SearchHitReason | null;
  /** After tapping the part number copies it (host shows a toast / marker). */
  onPartNumberCopied?: (noteId: string, partNumber: string) => void;
  /** True when this card is the latest part number copied in this session. */
  partNumberCopied?: boolean;
  /** Eager-load wall thumbs for above-the-fold cards. */
  priorityImage?: boolean;
  /** Ask the store to sign this image next (viewport-visible, still waiting). */
  onRequestWallImageUrl?: (imageId: string) => void;
  /**
   * True while this note’s first photo(s) are uploading — keep a grey media
   * band so the wall doesn’t flash a text-only card mid-capture.
   */
  imagePending?: boolean;
  /** Pick files to attach when this note has no photos yet. */
  onAddImages?: (files: File[]) => void;
  /** Add one unit of this note to the collection (or +1 when already in). */
  onIncrementCollection?: (noteId: string) => void;
  /** Remove one unit; at quantity 1 this removes the note from the collection. */
  onDecrementCollection?: (noteId: string) => void;
}

export const NoteCard = memo(function NoteCard({
  note,
  labels,
  noteTypes,
  stockLocations,
  selecting,
  selected,
  cartQuantity,
  sorted = false,
  showBarcodes,
  showPhotos,
  showDescription,
  showSpecialCase,
  showLabels,
  showAge,
  showTypeChip,
  showStock,
  onOpen,
  onOpenPhoto,
  onToggleSelect,
  onEnterSelect,
  onRangeSelect,
  onAssignDisposition,
  onAssignGuidelineLines,
  onAssignCategory,
  onAssignStock,
  onAssignLabels,
  onAssignPhotoSource,
  onCreateLabel,
  dragNoteIds,
  onNotesDragStart,
  pulse = false,
  remotePulse = false,
  onPulseEnd,
  searchQuery = '',
  relatedCount = 0,
  onShowRelated,
  usedWithCount = 0,
  onShowUsedWith,
  similarCount = 0,
  onShowSimilar,
  searchHitReason = null,
  onPartNumberCopied,
  partNumberCopied = false,
  priorityImage = false,
  onRequestWallImageUrl,
  imagePending = false,
  onAddImages,
  onIncrementCollection,
  onDecrementCollection,
}: NoteCardProps) {
  const inCollection = cartQuantity > 0;
  const canAdjustCollection = Boolean(
    onIncrementCollection || onDecrementCollection,
  );
  const bg = getBackground(note.background);
  const preview = note.images.slice(0, NOTE_PREVIEW_IMAGE_LIMIT);
  const overflow = Math.max(0, note.images.length - NOTE_PREVIEW_IMAGE_LIMIT);
  const hasImages = note.images.length > 0;
  /** Full media band when there are photos, or a grey band while upload is pending. */
  const showMediaBand = showPhotos && (hasImages || imagePending);
  // Keep add-photo controls on imageless cards during multi-select — they
  // belong to the note, and click handlers already stopPropagation.
  const canAddPhoto =
    Boolean(onAddImages) && showPhotos && !hasImages && !imagePending;
  const noteLabels = labels.filter((l) => note.labelIds.includes(l.id));
  const stock = stockLocations.find((s) => s.id === note.stockId);
  const partNumber = note.title.trim();
  const onPartNumber = (note.onPartNumber ?? '').trim();
  const title = partNumber || 'No part number';
  const noteType = noteTypeById(noteTypes, note.categoryId);
  const [assignField, setAssignField] = useState<MetaAssignField | null>(null);

  function openAssign(field: MetaAssignField) {
    if (selecting) return;
    setAssignField((current) => (current === field ? null : field));
  }

  async function handleTitleClick(e: MouseEvent) {
    if (selecting || !partNumber) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(partNumber);
      onPartNumberCopied?.(note.id, partNumber);
    } catch {
      // Clipboard may be blocked; leave UI unchanged.
    }
  }

  const cardRef = useRef<HTMLElement | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const pointerStart = useRef<{ x: number; y: number } | null>(null);
  const longPressActivated = useRef(false);
  const suppressUntil = useRef(0);

  // Capture combo: brief highlight when a new photo-note returns to the wall.
  // Remote pulses skip scroll so multi-note bursts do not yank the viewport.
  useEffect(() => {
    if (!pulse) return;
    const el = cardRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [pulse]);


  function armSuppress() {
    suppressUntil.current = Date.now() + SUPPRESS_MS;
  }

  function isSuppressed() {
    return Date.now() < suppressUntil.current;
  }

  function clearLongPressTimer() {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const onTouchEnd = (e: TouchEvent) => {
      if (!longPressActivated.current && !isSuppressed()) return;
      // Let collection strip taps synthesize clicks — rapid +/− must not be
      // eaten by the card-wide suppress window used for select long-press.
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest(`.${styles.collectionStrip}`)
      ) {
        return;
      }
      e.preventDefault();
      armSuppress();
    };
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => el.removeEventListener('touchend', onTouchEnd);
  }, []);

  function handlePointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    longPressActivated.current = false;
    if (selecting) return;
    pointerStart.current = { x: e.clientX, y: e.clientY };
    clearLongPressTimer();
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      longPressActivated.current = true;
      armSuppress();
      onEnterSelect(note.id);
    }, LONG_PRESS_MS);
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!pointerStart.current || longPressTimer.current == null) return;
    const dx = Math.abs(e.clientX - pointerStart.current.x);
    const dy = Math.abs(e.clientY - pointerStart.current.y);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      clearLongPressTimer();
      pointerStart.current = null;
    }
  }

  function handlePointerUp(e: React.PointerEvent) {
    clearLongPressTimer();
    pointerStart.current = null;
    // Prevent the compatibility mouse click that follows a touch long-press.
    if (longPressActivated.current) {
      e.preventDefault();
      armSuppress();
    }
  }


  function handleClick(e: React.MouseEvent) {
    if (longPressActivated.current || isSuppressed()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      onRangeSelect(note.id);
      return;
    }
    if (selecting || e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (selecting) {
        onToggleSelect(note.id);
      } else {
        onEnterSelect(note.id);
      }
      return;
    }
    onOpen(note.id);
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (longPressActivated.current || isSuppressed()) {
      return;
    }
    // Desktop right-click still enters/toggles selection.
    if (selecting) {
      onToggleSelect(note.id);
    } else {
      armSuppress();
      onEnterSelect(note.id);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (selecting) {
        onToggleSelect(note.id);
      } else {
        onOpen(note.id);
      }
    }
  }


  function handleDragStart(e: React.DragEvent) {
    const ids =
      dragNoteIds && dragNoteIds.length > 0 ? dragNoteIds : [note.id];
    setNoteDragData(e.dataTransfer, ids);
    armSuppress();
    onNotesDragStart?.();
  }

  function handleDragEnd() {
    armSuppress();
  }

  return (
    <article
      ref={cardRef}
      className={`${styles.card} ${selected ? styles.selected : ''} ${
        selecting && selected ? styles.draggable : ''
      } ${pulse ? styles.capturePulse : ''} ${
        remotePulse && !pulse ? styles.remotePulse : ''
      }`}
      onAnimationEnd={(event) => {
        if (!pulse && !remotePulse) return;
        if (event.target !== event.currentTarget) return;
        onPulseEnd?.(note.id);
      }}
      style={{ background: bg.surface, borderColor: bg.border }}
      draggable={selecting && selected}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? selected : undefined}
      aria-label={
        selecting
          ? `${selected ? 'Deselect' : 'Select'} note ${title}`
          : `Open note ${title}`
      }
    >
      {selecting && (
        <span
          className={`${styles.check} ${selected ? styles.checkOn : ''}`}
          aria-hidden
        >
          {selected && <Check size={14} strokeWidth={3} />}
        </span>
      )}

      {(note.pinned || inCollection || (SHOW_SORTED && sorted)) && (
        <div className={styles.badges}>
          {SHOW_SORTED && sorted && (
            <span
              className={styles.sortedBadge}
              title="Sorted"
              aria-label="Sorted"
            >
              ✅
            </span>
          )}
          {inCollection && (
            <span
              key={cartQuantity}
              className={styles.collectionBadge}
              title={`In collection ×${cartQuantity}`}
              aria-label={`In collection, quantity ${cartQuantity}`}
            >
              {cartQuantity}
            </span>
          )}
          {note.pinned && (
            <span className={styles.pinDot} title="Pinned" aria-label="Pinned" />
          )}
        </div>
      )}

      {showMediaBand && (
        <div
          className={`${styles.images} ${
            preview.length === 0
              ? styles.imagesEmpty
              : preview.length === 1
                ? styles.imagesSingle
                : styles.imagesSplit
          }`}
          aria-hidden={preview.length === 0 ? true : undefined}
        >
          {preview.length === 0 ? (
            /* Grey band = upload/signing in progress, not a permanent empty note. */
            <div className={styles.imagePlaceholder} />
          ) : (
            preview.map((img, index) => (
              <WallThumb
                key={img.id}
                imageId={img.id}
                thumbUrl={img.thumbUrl || img.url}
                fullUrl={img.url}
                priority={priorityImage}
                onVisibleWithoutUrl={onRequestWallImageUrl}
                openLabel={`View photo for ${title}`}
                onOpenPhoto={
                  onOpenPhoto && !selecting
                    ? () => onOpenPhoto(note.id)
                    : undefined
                }
                badge={
                  <>
                    {index === 0 &&
                      (note.photoSource || onAssignPhotoSource) && (
                        <PhotoSourcePill
                          source={note.photoSource}
                          onImage
                          showUnset={Boolean(onAssignPhotoSource)}
                          disabled={selecting || !onAssignPhotoSource}
                          expanded={assignField === 'photoSource'}
                          onClick={
                            selecting || !onAssignPhotoSource
                              ? undefined
                              : () => {
                                  armSuppress();
                                  openAssign('photoSource');
                                }
                          }
                        />
                      )}
                    {overflow > 0 && index === preview.length - 1 ? (
                      <span className={styles.overflow}>+{overflow}</span>
                    ) : null}
                  </>
                }
              />
            ))
          )}
        </div>
      )}

      {canAddPhoto && (
        <div className={styles.addPhotoStrip} role="group" aria-label="Add photo">
          <label
            className={styles.addPhotoAction}
            aria-label="Upload photo"
            title="Upload photo"
            onClick={(e) => {
              // Keep the card from opening; native file dialog can also
              // synthesize a click on the card when it closes.
              e.stopPropagation();
              armSuppress();
              const onFocus = () => {
                armSuppress();
                window.removeEventListener('focus', onFocus);
              };
              window.addEventListener('focus', onFocus);
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                armSuppress();
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (files.length > 0) onAddImages?.(files);
              }}
            />
            <ImagePlus size={16} strokeWidth={1.9} aria-hidden />
          </label>
          <label
            className={styles.addPhotoAction}
            aria-label="Take photo"
            title="Take photo"
            onClick={(e) => {
              e.stopPropagation();
              armSuppress();
              const onFocus = () => {
                armSuppress();
                window.removeEventListener('focus', onFocus);
              };
              window.addEventListener('focus', onFocus);
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => {
                armSuppress();
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (files.length > 0) onAddImages?.(files);
              }}
            />
            <Camera size={16} strokeWidth={1.9} aria-hidden />
          </label>
        </div>
      )}

      <div
        className={`${styles.body} ${showMediaBand ? styles.bodyImageFirst : ''}`}
      >
        <div className={styles.identity}>
          <div className={styles.titleRow}>
            <h3
              className={`${styles.title} ${
                partNumber && !selecting ? styles.titleCopyable : ''
              }`}
              title={
                partNumber && !selecting ? 'Copy part number' : undefined
              }
              onClick={handleTitleClick}
              onPointerDown={
                partNumber && !selecting
                  ? (e) => e.stopPropagation()
                  : undefined
              }
            >
              {highlightMatches(title, searchQuery)}
            </h3>
            {relatedCount > 1 && onShowRelated && (
              <button
                type="button"
                className={styles.relatedBtn}
                title={`Show all ${relatedCount} notes with this part number`}
                aria-label={`${relatedCount} notes with the same part number`}
                onClick={(e) => {
                  e.stopPropagation();
                  onShowRelated(note.id);
                }}
              >
                ×{relatedCount}
              </button>
            )}
            {similarCount > 0 && onShowSimilar && (
              <button
                type="button"
                className={`${styles.relatedBtn} ${styles.usedWithBtn}`}
                title={`Show ${similarCount} similar ${
                  similarCount === 1 ? 'note' : 'notes'
                }`}
                aria-label={`Similar ${similarCount} ${
                  similarCount === 1 ? 'note' : 'notes'
                }`}
                onClick={(e) => {
                  e.stopPropagation();
                  onShowSimilar(note.id);
                }}
              >
                similar {similarCount}
              </button>
            )}
            {usedWithCount > 0 && onShowUsedWith && (
              <button
                type="button"
                className={`${styles.relatedBtn} ${styles.usedWithBtn}`}
                title={`Show ${usedWithCount} used-with ${
                  usedWithCount === 1 ? 'note' : 'notes'
                }`}
                aria-label={`Used with ${usedWithCount} ${
                  usedWithCount === 1 ? 'note' : 'notes'
                }`}
                onClick={(e) => {
                  e.stopPropagation();
                  onShowUsedWith(note.id);
                }}
              >
                used with {usedWithCount}
              </button>
            )}
            {showAge && (
              <div className={styles.titleMeta}>
                <time
                  className={styles.age}
                  dateTime={new Date(note.createdAt).toISOString()}
                  title={`Created ${new Date(note.createdAt).toLocaleString()}`}
                >
                  {formatNoteAge(note.createdAt)}
                </time>
              </div>
            )}
            {partNumberCopied && (
              <span
                className={styles.copiedMark}
                title="Copied"
                aria-label="Copied"
              >
                <ClipboardCheck size={15} strokeWidth={2} aria-hidden />
              </span>
            )}
          </div>
          {onPartNumber ? (
            <p className={styles.onPart}>
              <span>På delen</span>
              {highlightMatches(onPartNumber, searchQuery)}
            </p>
          ) : null}
          {(showTypeChip || !noteType || showStock) && (
            <div
              className={styles.metaPrimary}
              aria-label={
                showTypeChip || !noteType
                  ? showStock
                    ? 'Type and stock'
                    : 'Type'
                  : 'Stock'
              }
            >
              {noteType && showTypeChip ? (
                <TypeChip
                  type={noteType}
                  label={
                    noteTypePathLabel(noteTypes, noteType.id) ?? undefined
                  }
                  muted
                  onClick={
                    selecting || !onAssignCategory
                      ? undefined
                      : () => openAssign('categoryId')
                  }
                />
              ) : !noteType ? (
                <button
                  type="button"
                  className={styles.missingMeta}
                  disabled={selecting || !onAssignCategory}
                  onClick={(e) => {
                    e.stopPropagation();
                    openAssign('categoryId');
                  }}
                  aria-haspopup="dialog"
                  aria-expanded={assignField === 'categoryId'}
                >
                  No type
                </button>
              ) : null}
              {showStock &&
                (stock ? (
                  <button
                    type="button"
                    className={styles.stock}
                    disabled={selecting || !onAssignStock}
                    onClick={(e) => {
                      e.stopPropagation();
                      openAssign('stockId');
                    }}
                    aria-haspopup="dialog"
                    aria-expanded={assignField === 'stockId'}
                  >
                    {stock.name}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.missingMeta}
                    disabled={selecting || !onAssignStock}
                    onClick={(e) => {
                      e.stopPropagation();
                      openAssign('stockId');
                    }}
                    aria-haspopup="dialog"
                    aria-expanded={assignField === 'stockId'}
                  >
                    No stock
                  </button>
                ))}
            </div>
          )}
        </div>
        {searchHitReason === 'usedWith' && (
          <p className={styles.searchReason}>used with</p>
        )}
        {searchHitReason === 'similar' && (
          <p className={styles.searchReason}>similar</p>
        )}
        {searchHitReason === 'mentioned' && (
          <p className={styles.searchReason}>mentioned</p>
        )}
        {showBarcodes && note.title.trim() && (
          <div className={styles.barcode}>
            <Barcode title={note.title} compact />
          </div>
        )}
        {showDescription && note.description.trim() && (
          <p className={styles.description}>
            {highlightMatches(note.description.trim(), searchQuery)}
          </p>
        )}
        {showSpecialCase && (note.specialCase ?? '').trim() && (
          <p className={styles.specialCase} title={note.specialCase}>
            <span className={styles.specialCaseMark} aria-hidden>
              !
            </span>
            {note.specialCase.trim()}
          </p>
        )}
        <div className={styles.context}>
          {SHOW_GUIDELINES && (
            <div className={styles.guidelineBlock}>
              <GuidelineLinesList
                lines={note.guidelineLines}
                disposition={note.disposition}
                disabled={selecting || !onAssignDisposition}
                expanded={assignField === 'disposition'}
                quiet={showMediaBand}
                onClick={
                  selecting || !onAssignDisposition
                    ? undefined
                    : () => openAssign('disposition')
                }
              />
            </div>
          )}
          {showLabels &&
            noteLabels.map((label) => (
              <button
                key={label.id}
                type="button"
                className={styles.labelChipBtn}
                disabled={selecting || !onAssignLabels}
                onClick={(e) => {
                  e.stopPropagation();
                  openAssign('labels');
                }}
                aria-haspopup="dialog"
                aria-expanded={assignField === 'labels'}
              >
                <LabelChip
                  name={label.name}
                  highlightQuery={searchQuery}
                  compact={showMediaBand}
                />
              </button>
            ))}
          {showLabels && onAssignLabels && onCreateLabel && (
            <button
              type="button"
              className={styles.addLabel}
              disabled={selecting}
              onClick={(e) => {
                e.stopPropagation();
                openAssign('labels');
              }}
              aria-haspopup="dialog"
              aria-expanded={assignField === 'labels'}
            >
              {noteLabels.length === 0 ? 'Add label' : '+'}
            </button>
          )}
        </div>
      </div>

      {(canAdjustCollection || inCollection) && (
        <div
          className={`${styles.collectionStrip} ${
            inCollection ? styles.collectionStripOn : ''
          }`}
          role="group"
          aria-label={
            inCollection
              ? `Collection quantity ${cartQuantity}`
              : 'Collection'
          }
        >
          {inCollection && onDecrementCollection ? (
            <button
              type="button"
              className={styles.collectionAction}
              title="Decrease collection quantity"
              aria-label={`Decrease collection quantity (currently ${cartQuantity})`}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onDecrementCollection(note.id);
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Minus size={15} strokeWidth={1.9} aria-hidden />
            </button>
          ) : (
            <span className={styles.collectionActionSpacer} aria-hidden />
          )}
          {inCollection ? (
            <span key={cartQuantity} className={styles.collectionQty}>
              {cartQuantity}
            </span>
          ) : (
            <span className={styles.collectionActionSpacer} aria-hidden />
          )}
          {onIncrementCollection ? (
            <button
              type="button"
              className={styles.collectionAction}
              title={
                inCollection
                  ? 'Add another to collection'
                  : 'Add to collection'
              }
              aria-label={
                inCollection
                  ? `Add another to collection (currently ${cartQuantity})`
                  : 'Add to collection'
              }
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onIncrementCollection(note.id);
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Plus size={15} strokeWidth={1.9} aria-hidden />
            </button>
          ) : (
            <span className={styles.collectionActionSpacer} aria-hidden />
          )}
        </div>
      )}

      {assignField &&
        (assignField !== 'labels' || (onAssignLabels && onCreateLabel)) &&
        (assignField !== 'photoSource' || onAssignPhotoSource) && (
        <MetaAssignPopover
          field={assignField}
          noteTitle={title}
          noteTypes={noteTypes}
          stockLocations={stockLocations}
          labels={labels}
          currentDisposition={(note.disposition ?? 'none') as NoteDisposition}
          currentGuidelineLines={note.guidelineLines}
          currentCategoryId={note.categoryId}
          currentStockId={note.stockId}
          currentLabelIds={note.labelIds}
          currentPhotoSource={note.photoSource}
          onAssignDisposition={(value) =>
            onAssignDisposition?.(note.id, value)
          }
          onAssignGuidelineLines={(lines) =>
            onAssignGuidelineLines?.(note.id, lines)
          }
          onAssignCategory={(value) => onAssignCategory?.(note.id, value)}
          onAssignStock={(value) => onAssignStock?.(note.id, value)}
          onAssignLabels={(labelIds) => onAssignLabels?.(note.id, labelIds)}
          onAssignPhotoSource={(value) =>
            onAssignPhotoSource?.(note.id, value)
          }
          onCreateLabel={onCreateLabel!}
          onClose={() => setAssignField(null)}
        />
      )}
    </article>
  );
});
