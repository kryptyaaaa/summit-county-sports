// Safe, deterministic photo essays. No scores, identities or plays are inferred.
export function withPhotoStory(event) {
  if (event.auto_photo_story !== true || event.published !== true ||
      event.article_headline || !event.gallery.length || !event.photographer ||
      !event.event_date || !event.category || !event.title) return event;
  const clean = (s) => typeof s === 'string' ? s.trim() : '';
  const title = clean(event.title);
  const credit = clean(event.photographer);
  const date = clean(event.event_date);
  const category = clean(event.category);
  if (!title || !credit || !category || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return event;
  const location = clean(event.location);
  const summary = clean(event.summary);
  const count = event.gallery.length;
  const opening = 'Summit County ' + (category === 'Concerts' ? 'Concerts' : 'Sports') +
    ' presents a photographic look at ' + title + ', documented on ' + date +
    (location ? ' at ' + location : '') + '.';
  const closing = 'The gallery brings together ' + count + (count === 1 ? ' photograph' : ' photographs') +
    ' credited to ' + credit + '. Explore the full collection below for a closer look at the event.';
  return {
    ...event,
    article_type: 'PHOTO ESSAY',
    article_headline: title + ' | In Photos',
    article_dek: category + ' coverage by ' + credit + '.',
    article_body: [opening, summary, closing].filter(Boolean).join('\n\n'),
    article_score: '',
    article_highlights: [],
    article_source_url: '',
    article_source_label: ''
  };
}
