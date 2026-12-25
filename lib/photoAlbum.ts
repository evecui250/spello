'use client';

import type { PhotoWord, PhotoSentence } from './ai';

// The Photo page's gallery, kept on this device only — in IndexedDB, not
// localStorage (a few dozen JPEGs would blow localStorage's ~5 MB) and not
// Supabase (photos are personal, and the server never keeps them; see the
// photo-vocabulary Edge Function). So the gallery is NOT synced across
// devices or kept after sign-out/reinstall; the words a learner added from
// a photo are ordinary custom words and sync as usual.

export interface PhotoEntry {
  id: string;
  createdAt: string;
  level: string;
  image: Blob; // the same ~1024px JPEG that was sent for analysis
  title: string;
  words: PhotoWord[];
  sentence: PhotoSentence;
}

const DB_NAME = 'spello-photos';
const STORE = 'entries';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function listPhotoEntries(): Promise<PhotoEntry[]> {
  const all = await withStore<PhotoEntry[]>('readonly', s => s.getAll());
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function savePhotoEntry(entry: PhotoEntry): Promise<IDBValidKey> {
  return withStore('readwrite', s => s.put(entry));
}

export function deletePhotoEntry(id: string): Promise<undefined> {
  return withStore('readwrite', s => s.delete(id));
}

// 1024px on the long side: plenty for naming objects (Huayu used the same),
// and small enough to upload fast on mobile data and keep the gallery light.
const MAX_SIDE = 1024;

// Any picked image -> an upright ~1024px JPEG. Drawing an <img> applies
// the photo's EXIF rotation in every current browser, so a portrait phone
// photo doesn't arrive sideways. iOS hands the page HEIC photos already
// converted to JPEG.
export async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Couldn't open that image."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn't read that image."))), 'image/jpeg', 0.85));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
