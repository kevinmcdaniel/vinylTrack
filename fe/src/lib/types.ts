// Mirrors the shapes the BE services return (be/src/service/*.ts). The API
// wraps every response in { message, data, status } — see apiGet in ./api.

export type Collection = {
  id: string;
  name: string;
  kind: 'physical' | 'digital' | string;
  ownerId: string;
  /** Who owns it (#125): enough for "Shared by", never an email. */
  owner?: { id: string; name: string | null };
  notes: string | null;
  albumCount: number;
};

export type CollectionRef = Pick<Collection, 'id' | 'name'> & { kind?: string };

export type Artist = {
  id: string;
  name: string;
  sortName: string | null;
  notes: string | null;
  /** #168: the MusicBrainz artist this is, and person | group | unknown. */
  musicbrainzId?: string | null;
  /** #169: the same on Discogs. */
  discogsId?: string | null;
  kind?: 'person' | 'group' | 'unknown';
};

export type Album = {
  id: string;
  collectionId: string;
  title: string;
  format: string | null;
  year: number | null;
  genre: string | null;
  notes: string | null;
  coverImageUrl: string | null;
  artists: Artist[];
  /** Two separate fields (#164): either can be set without the other. */
  labelId?: string | null;
  label?: { id: string; name: string } | null;
  catalogNumber?: string | null;
  /** Filled by a confirmed MusicBrainz lookup (#16); barcode as printed. */
  musicbrainzReleaseId?: string | null;
  /** The same for Discogs (#169): its release number, as text. */
  discogsReleaseId?: string | null;
  barcode?: string | null;
};

/**
 * A location with its immediate parent resolved — enough for "Basement → Shelf 3".
 *
 * It says *where*, never *whose* (#53): a location belongs to a collection and
 * carries no owner, so two collections sharing one shelf are two rows that
 * happen to share a name.
 */
export type Location = {
  id: string;
  name: string;
  kind: string;
  collectionId: string;
  parentLocationId: string | null;
  parent: { id: string; name: string } | null;
};

/**
 * Whoever a copy belongs to. Not a user: a grandparent or a kid too young to
 * sign in owns records without an account (#53), so there is no email here to
 * render by accident.
 */
export type Owner = { id: string; name: string };

/** GET /api/owner: the full row. `userId` says whether an account is linked; no email ever ships. */
export type OwnerRow = Owner & { userId: string | null };

/** GET /api/source: where a copy came from (#151). Only stores so far, and only the name is always known. */
export type Source = { id: string; type: string; name: string; city: string | null; state: string | null };

/** A catalog-number prefix a label used (#164). The id is what removing one takes. */
export type LabelAbbreviation = { id: string; abbreviation: string };
/** A record label (#164): the family's one list, each with zero or more abbreviations. */
export type Label = { id: string; name: string; abbreviations: LabelAbbreviation[] };

export type Copy = {
  id: string;
  albumId: string;
  locationId: string;
  location: Location;
  /**
   * The copy's own owner, so lending a record does not appear to change hands
   * (#53). Always set: the column is NOT NULL since #56.
   */
  ownerId: string;
  owner: Owner;
  sourceId: string | null;
  source: Source | null;
  dateAcquired: string | null;
  price: string | null;
  /** What's etched in this disc's run-out (#169). */
  matrixRunout?: string | null;
  condition: string | null;
  notes: string | null;
};

/** GET /api/copy?locationId= (#126): a copy with the album it is a copy of. */
export type LocationCopy = Copy & {
  album: { id: string; title: string; format: string | null; artists: { id: string; name: string }[] };
};

/** GET /api/album/:id — adds the owning collection and every owned copy. */
/** One track on an album (#167), in the album's order. */
export type Track = {
  id: string;
  disc: number;
  side: string | null;
  position: string | null;
  title: string;
  lengthMs: number | null;
  notes: string | null;
};

export type CreditRole = 'performer' | 'producer' | 'engineer' | 'composer' | 'lyricist' | 'arranger' | 'conductor' | 'other';

/** Who did what on an album (#168); `trackId` null = the whole album. */
export type Credit = {
  id: string;
  trackId: string | null;
  role: CreditRole;
  detail: string | null;
  creditedAs: string | null;
  source: 'musicbrainz' | 'discogs' | 'manual';
  artist: { id: string; name: string };
};

export type AlbumDetail = Album & {
  collection: CollectionRef & { kind: string };
  copies: Copy[];
  /** Ordered by disc, then the order written (#167). Only the album read has them. */
  tracks: Track[];
  /** In the order written (#168). Only the album read has them. */
  credits: Credit[];
};

/**
 * GET /api/album?includeCopies=true — the duplicate check (#13). Same rows as
 * the plain list, each carrying its copies, so "does anyone already own this,
 * and where" is one request rather than one per want-list row.
 */
export type AlbumWithCopies = Album & { copies: Copy[] };

/** GET /api/artist/:id — albums are scoped to the caller's collections (#33). */
export type ArtistDetail = Artist & {
  albums: (Album & { collection: CollectionRef })[];
  /** Albums they're credited on (#168), by title, each role once with its tracks ([] = whole album). */
  appearances: {
    album: { id: string; title: string; format: string | null; year: number | null; collection: CollectionRef };
    roles: { role: CreditRole; detail: string | null; tracks: string[] }[];
  }[];
  /** Who is in this group (#170), one per stint, in the order written. */
  members: GroupMember[];
  /** Groups they're in (#170), one per stint, earliest first. */
  memberOf: { artist: { id: string; name: string }; beginYear: number | null; endYear: number | null; detail: string | null }[];
};

/** One stint in a group (#170); `artist` is null when the member isn't one of ours. */
export type GroupMember = {
  artist: { id: string; name: string } | null;
  memberName: string;
  memberMusicbrainzId: string | null;
  beginYear: number | null;
  endYear: number | null;
  detail: string | null;
  source: 'musicbrainz' | 'discogs' | 'manual';
};

/** One owned album a want matched (#8, #13): the record itself, another pressing, or one by a wanted artist. */
export type WantMatch = {
  album: { id: string; title: string; artists: { id: string; name: string }[] };
  copies: { id: string; owner: Owner; location: { id: string; name: string; parent: { id: string; name: string } | null } }[];
};

/**
 * GET /api/want: an album want (`album` set) or an "anything by" artist want
 * (`artist` set), never both. `matches` only with `includeMatches=true`, and
 * only from the want's own collection.
 */
export type WantItem = {
  id: string;
  collectionId: string;
  artistId: string | null;
  albumId: string | null;
  artist: Artist | null;
  album: Album | null;
  priority: 'must-have' | 'nice-to-have' | string;
  notes: string | null;
  matches?: WantMatch[];
};

/** GET /api/admin/summary — back-office action items as counts (#90). */
export type AdminSummary = { pendingUsers: number; unlinkedOwners: number };

/** An account as admin `GET /api/user` returns it (#124). */
export type UserRow = { id: string; email: string; name: string | null; avatar: string | null; status: 'pending' | 'active' | 'denied'; isAdmin: boolean; createdAt: string };

/** One workload in GET /api/admin/health. A failing one is `down`, never an error. */
export type WorkloadHealth = {
  status: 'up' | 'down' | 'not configured';
  detail?: string;
  version?: string;
  mode?: string;
  latencyMs?: number;
  uptimeSeconds?: number;
};

/** GET /api/admin/health (#90). */
export type AdminHealth = { be: WorkloadHealth; db: WorkloadHealth; mailer: WorkloadHealth };

/** Where a lookup's answer came from (#169). Each names its release by its own id. */
export type LookupSource = 'musicbrainz' | 'discogs';
type ReleaseRef =
  | { source: 'musicbrainz'; musicbrainzReleaseId: string; discogsReleaseId?: undefined }
  | { source: 'discogs'; discogsReleaseId: string; musicbrainzReleaseId?: undefined };

/** GET /api/lookup/sources: what this server can search. */
export type LookupSources = Record<LookupSource, boolean>;

/** GET /api/lookup/<source>/search (#16, #169): which attempt found them, and the candidates. */
export type LookupSearchedBy = 'catalog-number' | 'barcode' | 'artist-title';
export type LookupCandidate = ReleaseRef & {
  title: string;
  artistCredit: string;
  date: string | null;
  country: string | null;
  format: string | null;
  labels: { name: string; catalogNumber: string | null }[];
  barcode: string | null;
  /** Discogs' search has no track count, and its images aren't ours to show. */
  trackCount: number | null;
  coverThumbUrl: string | null;
};
export type LookupSearch = { searchedBy: LookupSearchedBy | null; candidates: LookupCandidate[] };

/** GET /api/lookup/<source>/release/:id (#16, #169): album fields, with the label and artists of ours they match, if any. */
export type LookupRelease = ReleaseRef & {
  title: string;
  artistCredit: string;
  year: number | null;
  format: string | null;
  genre: string | null;
  barcode: string | null;
  catalogNumber: string | null;
  label: { name: string; match: { id: string; name: string } | null } | null;
  artists: { name: string; creditedAs: string; musicbrainzId?: string; discogsId?: string; match: { id: string; name: string } | null }[];
  coverImageUrl: string | null;
  /** What Discogs lists as etched in the run-out (#169), one per line: a copy's, so only suggested. */
  matrixRunout?: string | null;
  /** The source's track list (#167); no id or notes until saved. */
  tracks: Omit<Track, 'id' | 'notes'>[];
  /**
   * Everyone credited (#168), once each, with ours: by MusicBrainz id, or a
   * same-name artist with no id yet (`by: 'name'`), offered, never assumed.
   */
  people: LookupPerson[];
  /** Who did what; `track` is an index into `tracks`, null = whole album. */
  credits: (PersonRef & { role: CreditRole; detail: string | null; creditedAs: string | null; track: number | null })[];
  /** The full read failed and the release came without personnel (#168). */
  personnelSkipped?: boolean;
  /** The same pressing on Discogs, when MusicBrainz links one and the server can read it (#169). */
  linkedDiscogsId?: string | null;
  /** Discogs' credits that named a track its own list lacks (#169): those tracks were left out. */
  creditsLeftOut?: number;
};

/** Who a source says someone is: its own id for them, as lib/lookup.ts `personId` reads it. */
export type PersonRef =
  | { musicbrainzId: string; discogsId?: undefined }
  | { discogsId: string; musicbrainzId?: undefined };

export type LookupPerson = PersonRef & {
  name: string;
  kind: 'person' | 'group' | 'unknown';
  /** `kind` is our artist's own, so adopting a match never overwrites it. */
  match: { id: string; name: string; kind: 'person' | 'group' | 'unknown'; by: LookupSource | 'name' } | null;
};

/** GET /api/lookup/musicbrainz/artist/:id (#170): a group's members, one per stint, dated ones first. */
export type LookupGroup = {
  musicbrainzId: string;
  name: string;
  members: (LookupPerson & { musicbrainzId: string; beginYear: number | null; endYear: number | null; detail: string | null })[];
};
