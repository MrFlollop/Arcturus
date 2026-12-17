// Arcturus on Cloudflare: the rules that used to sit at the top of Code.gs (Hub v8.3.0), kept the same on purpose.
export const SERVER_VERSION = '10.2.1';
export const MIN_CLIENT_VERSION = '10.0.0';   // an older page (the Apps Script one) is asked to reload
export const SCHEMA_VERSION = 1;

export const LOCK_DAYS = 42;            // results keep updating for this many days after a post goes out, then lock
export const BIN_DAYS = 30;             // deleted posts are kept this long
export const SESSION_DAYS = 30;         // a sign-in lasts this long on a device
export const FEEDBACK_PER_HOUR = 10;
export const BACKUPS_KEPT = 30;         // nightly copies kept in the photo bucket, under backups/

export const STATUS_IDS = ['draft', 'ready', 'published', 'parked'];   // parked: 10.2.0, set from Tidy
export const PLATFORM_IDS = ['linkedin', 'instagram', 'tiktok'];
export const DEFAULT_PLATFORMS = ['linkedin', 'instagram'];
export const DEFAULT_PILLARS = [
  { id: 'p1', label: 'Pillar one', short: 'One', color: '#C25B3F', hidden: false },
  { id: 'p2', label: 'Pillar two', short: 'Two', color: '#4A7C6F', hidden: false },
  { id: 'p3', label: 'Pillar three', short: 'Three', color: '#5B5EA6', hidden: false },
  { id: 'p4', label: 'Pillar four', short: 'Four', color: '#B8860B', hidden: true },
  { id: 'p5', label: '', short: '', color: '#7B4F8E', hidden: true }
];

// The longest text the app may save in each field (the same limits as the Sheet had).
export const TEXT_LIMITS = { title: 300, body: 49000, photo_brief: 5000, post_url: 2000 };
// The words a person may edit freely. Two devices changing the same one of these is a conflict.
export const CONFLICT_FIELDS = ['title', 'body', 'photo_brief'];
export const METRICS = ['views', 'likes', 'comments', 'shares'];
// Every field of a post as the page sees it, in the Sheet's column order.
export const POST_FIELDS = ['id', 'title', 'pillar', 'status', 'platform', 'body', 'photo_brief', 'post_url',
  'embargoed', 'suggested_date', 'published_at', 'views', 'likes', 'comments', 'shares',
  'verdict', 'created_at', 'updated_at', 'notes'];
export const GROWTH_FIELDS = ['id', 'recorded_at', 'platform', 'connections', 'followers'];

export const GENERIC_ERROR = 'Something went wrong on our side. Please try again, and tell Oli if it keeps happening.';
