import { isCloudConfigured } from './supabaseClient';
import * as cloud from './cloudNotesStore';
import * as local from './localNotesStore';

function api() {
  return isCloudConfigured() ? cloud : local;
}

export const listNotes = (...args: Parameters<typeof local.listNotes>) =>
  api().listNotes(...args);
export const listSoftDeletedNotes = (
  ...args: Parameters<typeof local.listSoftDeletedNotes>
) => api().listSoftDeletedNotes(...args);
export const getNote = (...args: Parameters<typeof local.getNote>) =>
  api().getNote(...args);
export const fetchNotesByIds = (
  ...args: Parameters<typeof local.fetchNotesByIds>
) => api().fetchNotesByIds(...args);
export const listNotesChangedSince = (
  ...args: Parameters<typeof local.listNotesChangedSince>
) => api().listNotesChangedSince(...args);
export const ensureFullImageUrls = (
  ...args: Parameters<typeof local.ensureFullImageUrls>
) => api().ensureFullImageUrls(...args);
export const resolveWallThumbs = (
  ...args: Parameters<typeof local.resolveWallThumbs>
) => api().resolveWallThumbs(...args);
export const wallSignedUrlsAreStale = (
  ...args: Parameters<typeof local.wallSignedUrlsAreStale>
) => api().wallSignedUrlsAreStale(...args);
export const refreshExpiredSignedUrls = (
  ...args: Parameters<typeof local.refreshExpiredSignedUrls>
) => api().refreshExpiredSignedUrls(...args);
export const resignNoteImage = (
  ...args: Parameters<typeof local.resignNoteImage>
) => api().resignNoteImage(...args);
export const prioritizeWallImages = (
  ...args: Parameters<typeof local.prioritizeWallImages>
) => api().prioritizeWallImages(...args);
export const backfillWallThumbs = (
  ...args: Parameters<typeof local.backfillWallThumbs>
) => api().backfillWallThumbs(...args);
export const createNote = (...args: Parameters<typeof local.createNote>) =>
  api().createNote(...args);
export const updateNote = (...args: Parameters<typeof local.updateNote>) =>
  api().updateNote(...args);
export const softDeleteNotes = (
  ...args: Parameters<typeof local.softDeleteNotes>
) => api().softDeleteNotes(...args);
export const restoreNotes = (...args: Parameters<typeof local.restoreNotes>) =>
  api().restoreNotes(...args);
export const purgeNotes = (...args: Parameters<typeof local.purgeNotes>) =>
  api().purgeNotes(...args);
export const purgeSoftDeletedNotes = (
  ...args: Parameters<typeof local.purgeSoftDeletedNotes>
) => api().purgeSoftDeletedNotes(...args);
export const deleteNote = (...args: Parameters<typeof local.deleteNote>) =>
  api().deleteNote(...args);
export const addImage = (...args: Parameters<typeof local.addImage>) =>
  api().addImage(...args);
export const removeImage = (...args: Parameters<typeof local.removeImage>) =>
  api().removeImage(...args);
export const reorderImages = (
  ...args: Parameters<typeof local.reorderImages>
) => api().reorderImages(...args);
export const listLabels = (...args: Parameters<typeof local.listLabels>) =>
  api().listLabels(...args);
export const createLabel = (...args: Parameters<typeof local.createLabel>) =>
  api().createLabel(...args);
export const deleteLabel = (...args: Parameters<typeof local.deleteLabel>) =>
  api().deleteLabel(...args);
export const setNoteLabels = (
  ...args: Parameters<typeof local.setNoteLabels>
) => api().setNoteLabels(...args);
export const listNoteTypes = (
  ...args: Parameters<typeof local.listNoteTypes>
) => api().listNoteTypes(...args);
export const createNoteType = (
  ...args: Parameters<typeof local.createNoteType>
) => api().createNoteType(...args);
export const deleteNoteType = (
  ...args: Parameters<typeof local.deleteNoteType>
) => api().deleteNoteType(...args);
export const listStockLocations = (
  ...args: Parameters<typeof local.listStockLocations>
) => api().listStockLocations(...args);
export const createStockLocation = (
  ...args: Parameters<typeof local.createStockLocation>
) => api().createStockLocation(...args);
export const deleteStockLocation = (
  ...args: Parameters<typeof local.deleteStockLocation>
) => api().deleteStockLocation(...args);
export const listReactionsForNote = (
  ...args: Parameters<typeof local.listReactionsForNote>
) => api().listReactionsForNote(...args);
export const listAllReactions = (
  ...args: Parameters<typeof local.listAllReactions>
) => api().listAllReactions(...args);
export const toggleReaction = (
  ...args: Parameters<typeof local.toggleReaction>
) => api().toggleReaction(...args);
export const listCartItems = (
  ...args: Parameters<typeof local.listCartItems>
) => api().listCartItems(...args);
export const addToCart = (...args: Parameters<typeof local.addToCart>) =>
  api().addToCart(...args);
export const setCartQuantity = (
  ...args: Parameters<typeof local.setCartQuantity>
) => api().setCartQuantity(...args);
export const removeFromCart = (
  ...args: Parameters<typeof local.removeFromCart>
) => api().removeFromCart(...args);
export const clearCart = (...args: Parameters<typeof local.clearCart>) =>
  api().clearCart(...args);
export const cartUnitCount = local.cartUnitCount;
export const listNoteLinks = (
  ...args: Parameters<typeof local.listNoteLinks>
) => api().listNoteLinks(...args);
export const linkNotes = (...args: Parameters<typeof local.linkNotes>) =>
  api().linkNotes(...args);
export const unlinkNotes = (...args: Parameters<typeof local.unlinkNotes>) =>
  api().unlinkNotes(...args);
export const restoreNoteLinks = (
  ...args: Parameters<typeof local.restoreNoteLinks>
) => api().restoreNoteLinks(...args);
export const removeNoteLinks = (
  ...args: Parameters<typeof local.removeNoteLinks>
) => api().removeNoteLinks(...args);
export const listSimilarLinks = (
  ...args: Parameters<typeof local.listSimilarLinks>
) => api().listSimilarLinks(...args);
export const linkSimilarNotes = (
  ...args: Parameters<typeof local.linkSimilarNotes>
) => api().linkSimilarNotes(...args);
export const unlinkSimilarNotes = (
  ...args: Parameters<typeof local.unlinkSimilarNotes>
) => api().unlinkSimilarNotes(...args);
export const restoreSimilarLinks = (
  ...args: Parameters<typeof local.restoreSimilarLinks>
) => api().restoreSimilarLinks(...args);
export const removeSimilarLinks = (
  ...args: Parameters<typeof local.removeSimilarLinks>
) => api().removeSimilarLinks(...args);
