export interface Painting {
  row: number;
  file: string;
  title: string;
  artist: string;
  date: string;
  museum: string;
  page: string;
  width: number;
  height: number;
}

export interface BoardRecord {
  id: string;
  name: string;
  shareCode: string | null;
  isPublic: boolean;
  files: Record<string, number>;
  createdAt: number;
  updatedAt: number;
}

export interface UserState {
  ownerId: string;
  isGuest: boolean;
  handle: string | null;
  displayName: string | null;
  shareLikes: boolean;
  likesShareCode: string | null;
  saved: Record<string, number>;
  hidden: Record<string, number>;
  opened: Record<string, number>;
  swipeYes: string[];
  swipeNo: string[];
  boards: BoardRecord[];
}

export interface UserAccount {
  id: string;
  email: string;
  name: string;
}

export interface SharedBoardView {
  name: string;
  shareCode: string;
  ownerHandle: string | null;
  ownerName: string | null;
  isLikes: boolean;
  files: string[];
  updatedAt: number;
}

export interface CuratedBoardSummary {
  slug: string;
  name: string;
  subtitle: string;
  count: number;
  covers: string[];
}

export interface CuratedBoardDetail {
  slug: string;
  name: string;
  subtitle: string;
  files: string[];
  covers: string[];
}

export interface PublicBoardSummary {
  name: string;
  shareCode: string;
  ownerHandle: string | null;
  ownerName: string | null;
  count: number;
  covers: string[];
  updatedAt: number;
}

export interface PublicProfileView {
  handle: string;
  displayName: string | null;
  boards: PublicBoardSummary[];
  likes: {
    shareCode: string;
    count: number;
    covers: string[];
  } | null;
}

export interface PaintingAbout {
  from: string;
  text?: string;
  fact?: string;
  medium?: string;
  size?: string;
  artist?: string;
}

export interface SharedTasteCard {
  code: string;
  files: string[];
  artists: string[];
  eraLabel: string | null;
  ownerHandle: string | null;
  createdAt: number;
}

export type RawIndexItem = [string, string, string, string, string, string, number?, number?];

export interface RawIndex {
  dims: number;
  scale: number;
  items: RawIndexItem[];
}

const VIA: Record<string, string> = {
  'commons.wikimedia.org': 'Wikimedia Commons',
  'www.europeana.eu': 'Europeana'
};

export function whereIs(museum: string, page: string): string {
  if (page.startsWith('/')) return 'Tessarum phone wallpaper';
  try {
    const via = VIA[new URL(page).host];
    if (!via) return `At ${museum}`;
    return museum === via ? `On ${via}` : `At ${museum}, via ${via}`;
  } catch {
    return museum;
  }
}

export function shortSource(museum: string, page: string): string {
  if (page.startsWith('/')) return 'Tessarum';
  try {
    return VIA[new URL(page).host] ?? museum;
  } catch {
    return museum;
  }
}

export function museumHref(page: string): string {
  if (page.startsWith('/')) return `https://tessarum.com${page}`;
  return page;
}

export function formatWhen(artist: string, date: string, lives: Record<string, string>): string {
  return date || (lives[artist] ? `(${lives[artist]})` : '');
}

export function formatByline(artist: string, at: string): string {
  if (artist && at) return `${artist}${at.startsWith('(') ? ' ' : ', '}${at}`;
  return artist || at;
}
